// AI 입점 심사(A-115) 읽기·저장을 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다 (0034 shop_reviews, admin_actions).
// 한 트랜잭션 안에서는 now()가 같아서, 다시 신청한 것은 신청 시각을 직접 바꿔 흉내 낸다.

import { and, eq, sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';

import { adminActions, shopReviews, shops } from '@/db/schema';
import type { ShopReviewReadValues } from '@/db/schema/shops';

import {
  createTestCustomer,
  createTestReservation,
  createTestShop,
  createTestUser,
  seenShop,
} from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../tests/db/test-db';
import { readShopForAiReview, saveShopReview } from './ai-review-store';
import type { AppliedBusinessInfo } from './business-doc-ai';
import { recordBusinessDocIntake } from './business-doc-wait-store';
import { reviewShop } from './review-store';

type Db = Parameters<typeof readShopForAiReview>[0] & Parameters<typeof saveShopReview>[0];

/** 마이크로초까지 있는 신청 시각. JS Date(밀리초)로 바꾸면 이 값을 그대로 남기지 못한다 */
const APPLIED_AT = '2026-12-08 13:00:00.123456+09';

const READ: ShopReviewReadValues = {
  businessRegistrationNumber: '123-45-67891',
  businessName: '테스트 미용실',
  representativeName: '테스트 원장',
  openedOn: '2026-01-01',
  address: '경기도 안산시 단원구 테스트로 1',
  businessType: '서비스업',
  businessItem: '미용업',
};

const APPLIED: AppliedBusinessInfo = {
  businessRegistrationNumber: '1234567891',
  businessName: '테스트 미용실',
  representativeName: '테스트 원장',
  openedOn: '2026-01-01',
  roadAddress: '경기 안산시 단원구 테스트로 1',
  jibunAddress: null,
  category: 'hair',
};

/** 다른 테스트 데이터와 겹치지 않는 사업자등록번호(숫자 10자리) */
function uniqueNumber(): string {
  return String(Math.floor(Math.random() * 9_000_000_000) + 1_000_000_000);
}

/** 승인 대기 샵(신청 시각 APPLIED_AT) */
async function pendingShop(tx: TestTx, change: Partial<typeof shops.$inferInsert> = {}) {
  const shop = await createTestShop(tx, {
    businessRegistrationNumber: uniqueNumber(),
    ...change,
  });
  await tx
    .update(shops)
    .set({ appliedAt: sql`${APPLIED_AT}::timestamptz` })
    .where(eq(shops.id, shop.shopId));
  return shop;
}

/** 심사가 지금 샵의 값을 보고 끝났을 때 저장에 넘기는 값(그사이 바뀐 것이 없다) */
async function checkedNow(tx: TestTx, shopId: string) {
  const shop = await readShopForAiReview(tx as unknown as Db, shopId);
  if (!shop) throw new Error('샵이 없어요');
  return { applied: shop.applied, businessDocPath: shop.businessDocPath };
}

async function shopRow(tx: TestTx, shopId: string) {
  const [row] = await tx.select().from(shops).where(eq(shops.id, shopId));
  return row;
}

async function reviewRows(tx: TestTx, shopId: string) {
  return tx
    .select({
      result: shopReviews.result,
      issues: shopReviews.issues,
      readValues: shopReviews.readValues,
      model: shopReviews.model,
      // 남긴 신청 시각이 그 신청의 shops.applied_at과 마이크로초까지 같은지
      sameAppliedAt: sql<boolean>`${shopReviews.appliedAt} = ${APPLIED_AT}::timestamptz`,
    })
    .from(shopReviews)
    .where(eq(shopReviews.shopId, shopId));
}

async function shopActions(tx: TestTx, shopId: string) {
  return tx
    .select({ adminId: adminActions.adminId, action: adminActions.action })
    .from(adminActions)
    .where(and(eq(adminActions.targetType, 'shop'), eq(adminActions.targetId, shopId)));
}

describeDb('AI 입점 심사 읽기·저장 (실제 DB)', () => {
  afterAll(closeTestDb);

  describe('readShopForAiReview', () => {
    it('원장님이 적은 값·국세청·지역과 신청 시각을 DB 글자 그대로(마이크로초까지) 읽는다', async () => {
      await withRollback(async (tx) => {
        const number = uniqueNumber();
        const { shopId } = await pendingShop(tx, {
          businessRegistrationNumber: number,
          jibunAddress: '경기 안산시 단원구 고잔동 1',
          ntsCheck: 'verified',
          ntsCheckedAt: new Date('2026-12-08T04:00:00Z'),
        });
        const shop = await readShopForAiReview(tx as unknown as Db, shopId);
        expect(shop).toMatchObject({
          shopId,
          ownerId: expect.any(String),
          status: 'pending',
          reviewed: false,
          businessDocPath: 'test/business-doc.pdf',
          applied: {
            businessRegistrationNumber: number,
            businessName: '테스트 미용실',
            representativeName: '테스트 원장',
            openedOn: '2026-01-01',
            roadAddress: '경기 안산시 단원구 테스트로 1',
            jibunAddress: '경기 안산시 단원구 고잔동 1',
            category: 'hair',
          },
          ntsCheck: 'verified',
          sigunguCode: '41273',
          region: '경기 안산시 단원구',
          sameBusinessShopCount: 0,
          ownerFaultCount: 0,
          rejectedCount: 0,
        });
        expect(shop?.appliedAt).toContain('.123456');
        const [same] = await tx
          .select({
            same: sql<boolean>`${shop?.appliedAt}::timestamptz = ${APPLIED_AT}::timestamptz`,
          })
          .from(shops)
          .where(eq(shops.id, shopId));
        expect(same.same).toBe(true);
      });
    });

    it('없는 샵이면 null', async () => {
      await withRollback(async (tx) => {
        expect(await readShopForAiReview(tx as unknown as Db, crypto.randomUUID())).toBeNull();
      });
    });

    it('같은 사업자등록번호의 다른 샵을 숫자만 비교해 상태와 상관없이 세고, 자기 샵과 다른 번호는 뺀다', async () => {
      await withRollback(async (tx) => {
        const number = uniqueNumber();
        const hyphened = `${number.slice(0, 3)}-${number.slice(3, 5)}-${number.slice(5)}`;
        const { shopId } = await pendingShop(tx, { businessRegistrationNumber: number });
        await createTestShop(tx, { businessRegistrationNumber: hyphened, status: 'approved' });
        await createTestShop(tx, { businessRegistrationNumber: number, status: 'rejected' });
        await createTestShop(tx, { businessRegistrationNumber: uniqueNumber() });
        const shop = await readShopForAiReview(tx as unknown as Db, shopId);
        expect(shop?.sameBusinessShopCount).toBe(2);
      });
    });

    it('같은 번호 다른 샵들의 원장님 사정 취소만 센다(손님 취소·다른 번호 샵의 원장님 사정 취소는 뺀다)', async () => {
      await withRollback(async (tx) => {
        const number = uniqueNumber();
        const { shopId } = await pendingShop(tx, { businessRegistrationNumber: number });
        const before = await createTestShop(tx, {
          businessRegistrationNumber: number,
          status: 'approved',
        });
        const unrelated = await createTestShop(tx, { status: 'approved' });
        const { customerId } = await createTestCustomer(tx);
        const cancelled = (cancelActor: 'owner_fault' | 'customer') => ({
          cancelActor,
          cancelledAt: new Date('2026-10-31T10:00:00+09:00'),
        });
        await createTestReservation(
          tx,
          before,
          customerId,
          '09:00',
          '10:00',
          'cancelled',
          cancelled('owner_fault'),
        );
        await createTestReservation(
          tx,
          before,
          customerId,
          '10:00',
          '11:00',
          'cancelled',
          cancelled('owner_fault'),
        );
        await createTestReservation(
          tx,
          before,
          customerId,
          '11:00',
          '12:00',
          'cancelled',
          cancelled('customer'),
        );
        await createTestReservation(
          tx,
          unrelated,
          customerId,
          '09:00',
          '10:00',
          'cancelled',
          cancelled('owner_fault'),
        );
        const shop = await readShopForAiReview(tx as unknown as Db, shopId);
        expect(shop).toMatchObject({ sameBusinessShopCount: 1, ownerFaultCount: 2 });
      });
    });

    it('이 샵의 반려 횟수(운영자 작업 기록 shop.reject)를 센다. 승인 기록과 다른 샵의 반려는 뺀다', async () => {
      await withRollback(async (tx) => {
        const adminId = await createTestUser(tx);
        const { shopId } = await pendingShop(tx);
        const other = await pendingShop(tx);
        const action = (targetId: string, name: string) => ({
          adminId,
          action: name,
          targetType: 'shop',
          targetId,
        });
        await tx
          .insert(adminActions)
          .values([
            action(shopId, 'shop.reject'),
            action(shopId, 'shop.reject'),
            action(shopId, 'shop.approve'),
            action(other.shopId, 'shop.reject'),
          ]);
        const shop = await readShopForAiReview(tx as unknown as Db, shopId);
        expect(shop?.rejectedCount).toBe(2);
      });
    });
  });

  describe('saveShopReview', () => {
    it('걸린 이유가 없고 같은 신청의 승인 대기면 자동 승인: 샵 승인(처리한 운영자 없음), shop.auto_approve 기록, 심사 한 줄', async () => {
      await withRollback(async (tx) => {
        const { shopId } = await pendingShop(tx);
        const saved = await saveShopReview(tx as unknown as Db, {
          autoApprove: true,
          shopId,
          appliedAt: APPLIED_AT,
          checked: await checkedNow(tx, shopId),
          readValues: READ,
          model: 'claude-haiku-5-5',
          issues: [],
        });
        expect(saved).toEqual({ result: 'auto_approved' });
        expect(await shopRow(tx, shopId)).toMatchObject({
          status: 'approved',
          reviewedAt: expect.any(Date),
          reviewedBy: null,
          rejectionReason: null,
        });
        expect(await shopActions(tx, shopId)).toEqual([
          { adminId: null, action: 'shop.auto_approve' },
        ]);
        expect(await reviewRows(tx, shopId)).toEqual([
          {
            result: 'auto_approved',
            issues: [],
            readValues: READ,
            model: 'claude-haiku-5-5',
            sameAppliedAt: true,
          },
        ]);
        // 이 신청은 심사했다
        const shop = await readShopForAiReview(tx as unknown as Db, shopId);
        expect(shop?.reviewed).toBe(true);
      });
    });

    it('자동 승인이 꺼져 있으면(기본) 걸린 이유가 없어도 운영자 확인 필요(auto_approve_off)로 남기고 샵은 승인 대기 그대로다', async () => {
      await withRollback(async (tx) => {
        const { shopId } = await pendingShop(tx);
        const saved = await saveShopReview(tx as unknown as Db, {
          autoApprove: false,
          shopId,
          appliedAt: APPLIED_AT,
          checked: await checkedNow(tx, shopId),
          readValues: READ,
          model: 'claude-haiku-5-5',
          issues: [],
        });
        expect(saved).toEqual({ result: 'needs_admin' });
        expect(await shopRow(tx, shopId)).toMatchObject({ status: 'pending', reviewedBy: null });
        expect(await shopActions(tx, shopId)).toEqual([]);
        expect(await reviewRows(tx, shopId)).toEqual([
          {
            result: 'needs_admin',
            issues: [{ code: 'auto_approve_off' }],
            readValues: READ,
            model: 'claude-haiku-5-5',
            sameAppliedAt: true,
          },
        ]);
      });
    });

    it('걸린 이유가 있으면 운영자 확인 필요로 남기고 샵은 승인 대기 그대로, 운영자 작업 기록은 없다', async () => {
      await withRollback(async (tx) => {
        const { shopId } = await pendingShop(tx);
        const issues = [{ code: 'ai_failed' }, { code: 'nts_unavailable' }];
        const saved = await saveShopReview(tx as unknown as Db, {
          autoApprove: true,
          shopId,
          appliedAt: APPLIED_AT,
          checked: await checkedNow(tx, shopId),
          readValues: null,
          model: null,
          issues,
        });
        expect(saved).toEqual({ result: 'needs_admin' });
        expect((await shopRow(tx, shopId)).status).toBe('pending');
        expect(await shopActions(tx, shopId)).toEqual([]);
        expect(await reviewRows(tx, shopId)).toEqual([
          { result: 'needs_admin', issues, readValues: null, model: null, sameAppliedAt: true },
        ]);
      });
    });

    it('모두 맞았어도 지금 등록증이 가리기 전이면 자동 승인하지 않고 resident_number_waiting으로 남긴다(#907)', async () => {
      await withRollback(async (tx) => {
        const path = 'users/user-1/newer.jpg';
        const { shopId } = await pendingShop(tx, { businessDocPath: path });
        await recordBusinessDocIntake(tx as unknown as Db, {
          shopId,
          path,
          wait: 'ai_unavailable',
          now: new Date('2026-12-08T13:01:00+09:00'),
        });
        const saved = await saveShopReview(tx as unknown as Db, {
          autoApprove: true,
          shopId,
          appliedAt: APPLIED_AT,
          checked: await checkedNow(tx, shopId),
          readValues: READ,
          model: 'claude-haiku-5-5',
          issues: [],
        });
        expect(saved).toEqual({ result: 'needs_admin' });
        expect((await reviewRows(tx, shopId))[0].issues).toEqual([
          { code: 'resident_number_waiting' },
        ]);
        expect(await shopRow(tx, shopId)).toMatchObject({ status: 'pending' });
      });
    });

    describe('AI를 기다리는 사이 원장님이 고친 값 (AIREVIEW-14)', () => {
      it.each<[string, Partial<typeof shops.$inferInsert>]>([
        ['사업자등록번호', { businessRegistrationNumber: '9999999999' }],
        ['상호', { businessName: '바꾼 상호' }],
        ['대표자', { representativeName: '바꾼 대표' }],
        ['개업일자', { openedOn: '2020-02-02' }],
        ['주소', { roadAddress: '경기 안산시 단원구 바꾼로 2' }],
        ['지번 주소', { jibunAddress: '경기 안산시 단원구 바꾼동 2' }],
        ['업종', { category: 'nail_lash' }],
        ['등록증', { businessDocPath: 'users/user-1/newer.jpg' }],
      ])(
        '%s만 고쳐도 모두 맞았다고 자동 승인하지 않고 changed_while_reading으로 남긴다',
        async (_, change) => {
          await withRollback(async (tx) => {
            const { shopId } = await pendingShop(tx);
            const checked = await checkedNow(tx, shopId);
            await tx.update(shops).set(change).where(eq(shops.id, shopId));
            const saved = await saveShopReview(tx as unknown as Db, {
              autoApprove: true,
              shopId,
              appliedAt: APPLIED_AT,
              checked,
              readValues: READ,
              model: 'claude-haiku-5-5',
              issues: [],
            });
            expect(saved).toEqual({ result: 'needs_admin' });
            expect((await reviewRows(tx, shopId))[0].issues).toEqual([
              { code: 'changed_while_reading' },
            ]);
            expect((await shopRow(tx, shopId)).status).toBe('pending');
            expect(await shopActions(tx, shopId)).toEqual([]);
          });
        },
      );

      it('등록증과 견주지 않는 값(전화번호·소개)을 고친 것은 막지 않고 자동 승인한다', async () => {
        await withRollback(async (tx) => {
          const { shopId } = await pendingShop(tx);
          const checked = await checkedNow(tx, shopId);
          await tx
            .update(shops)
            .set({ phone: '000-1111-2222', description: '고친 소개' })
            .where(eq(shops.id, shopId));
          const saved = await saveShopReview(tx as unknown as Db, {
            autoApprove: true,
            shopId,
            appliedAt: APPLIED_AT,
            checked,
            readValues: READ,
            model: 'claude-haiku-5-5',
            issues: [],
          });
          expect(saved).toEqual({ result: 'auto_approved' });
        });
      });
    });

    it('AI를 기다리는 사이 운영자가 먼저 승인했으면 자동 승인하지 않고 reviewed_before_ai로 남긴다', async () => {
      await withRollback(async (tx) => {
        const adminId = await createTestUser(tx);
        const { shopId } = await pendingShop(tx);
        const seen = await seenShop(tx, shopId);
        const target = { shopId, adminId, seen };
        await reviewShop(tx as unknown as Db, { ...target, decision: 'approve' });
        const saved = await saveShopReview(tx as unknown as Db, {
          autoApprove: true,
          shopId,
          appliedAt: APPLIED_AT,
          checked: await checkedNow(tx, shopId),
          readValues: READ,
          model: 'claude-haiku-5-5',
          issues: [],
        });
        expect(saved).toEqual({ result: 'needs_admin' });
        expect(await shopActions(tx, shopId)).toEqual([{ adminId, action: 'shop.approve' }]);
        expect(await reviewRows(tx, shopId)).toEqual([
          expect.objectContaining({
            result: 'needs_admin',
            issues: [{ code: 'reviewed_before_ai' }],
          }),
        ]);
      });
    });

    it('AI를 기다리는 사이 다시 신청했으면(신청 시각이 바뀜) 지난 신청으로 남기고 자동 승인하지 않는다', async () => {
      await withRollback(async (tx) => {
        const { shopId } = await pendingShop(tx);
        await tx
          .update(shops)
          .set({ appliedAt: sql`${shops.appliedAt} + interval '1 second'` })
          .where(eq(shops.id, shopId));
        const saved = await saveShopReview(tx as unknown as Db, {
          autoApprove: true,
          shopId,
          appliedAt: APPLIED_AT,
          checked: await checkedNow(tx, shopId),
          readValues: READ,
          model: 'claude-haiku-5-5',
          issues: [],
        });
        expect(saved).toEqual({ result: 'needs_admin' });
        expect((await shopRow(tx, shopId)).status).toBe('pending');
        expect(await shopActions(tx, shopId)).toEqual([]);
        expect(await reviewRows(tx, shopId)).toEqual([
          expect.objectContaining({
            issues: [{ code: 'reviewed_before_ai' }],
            sameAppliedAt: true,
          }),
        ]);
        // 새 신청은 아직 심사하지 않았다
        const shop = await readShopForAiReview(tx as unknown as Db, shopId);
        expect(shop?.reviewed).toBe(false);
      });
    });

    it('같은 신청을 두 번 저장하면 두 번째는 아무것도 바꾸지 않고 null', async () => {
      await withRollback(async (tx) => {
        const { shopId } = await pendingShop(tx);
        const input = {
          autoApprove: true,
          shopId,
          appliedAt: APPLIED_AT,
          checked: await checkedNow(tx, shopId),
          readValues: READ,
          model: 'claude-haiku-5-5',
          issues: [],
        };
        expect(await saveShopReview(tx as unknown as Db, input)).toEqual({
          result: 'auto_approved',
        });
        expect(await saveShopReview(tx as unknown as Db, input)).toBeNull();
        expect(await reviewRows(tx, shopId)).toHaveLength(1);
        expect(await shopActions(tx, shopId)).toHaveLength(1);
      });
    });

    it('없는 샵이면 null', async () => {
      await withRollback(async (tx) => {
        expect(
          await saveShopReview(tx as unknown as Db, {
            autoApprove: true,
            shopId: crypto.randomUUID(),
            appliedAt: APPLIED_AT,
            checked: { applied: APPLIED, businessDocPath: null },
            readValues: null,
            model: null,
            issues: [{ code: 'ai_failed' }],
          }),
        ).toBeNull();
      });
    });
  });
});
