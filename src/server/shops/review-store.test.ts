// 입점 심사 상태 저장과 고객 조회 조건 (#50 2장). 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.

import { and, eq, inArray } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';

import { adminActions, businessDocWaits, shops } from '@/db/schema';
import type { ShopStatus } from '@/db/schema/shops';

import { createTestShop, createTestUser, seenShop } from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../tests/db/test-db';
import { recordBusinessDocIntake } from './business-doc-wait-store';
import {
  assertShopApproved,
  autoApproveShop,
  deleteRejectedShopDoc,
  readShopReviewStatus,
  resubmitShop,
  reviewShop,
} from './review-store';
import { customerVisibleShop } from './visibility';

const shopRow = async (tx: TestTx, shopId: string) =>
  (await tx.select().from(shops).where(eq(shops.id, shopId)))[0];

const actionsFor = (tx: TestTx, shopId: string) =>
  tx
    .select({
      adminId: adminActions.adminId,
      action: adminActions.action,
      targetType: adminActions.targetType,
      memo: adminActions.memo,
    })
    .from(adminActions)
    .where(eq(adminActions.targetId, shopId));

describeDb('입점 심사 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('가입 직후 샵은 승인 대기이고 신청 시각이 있다', async () => {
    await withRollback(async (tx) => {
      const { shopId } = await createTestShop(tx);
      expect(await readShopReviewStatus(tx, shopId)).toMatchObject({
        status: 'pending',
        rejectionReason: null,
        reviewedAt: null,
      });
      expect((await readShopReviewStatus(tx, shopId))?.appliedAt).toBeInstanceOf(Date);
      expect(await readShopReviewStatus(tx, crypto.randomUUID())).toBeNull();
    });
  });

  it('승인하면 상태·심사 시각·심사한 사람을 저장하고 운영자 작업 기록을 남긴다', async () => {
    await withRollback(async (tx) => {
      const { shopId } = await createTestShop(tx);
      const adminId = await createTestUser(tx);

      const seen = await seenShop(tx, shopId);
      expect(await reviewShop(tx, { shopId, adminId, seen, decision: 'approve' })).toEqual({
        ok: true,
        data: null,
      });
      const row = await shopRow(tx, shopId);
      expect(row).toMatchObject({ status: 'approved', rejectionReason: null, reviewedBy: adminId });
      expect(row.reviewedAt).toBeInstanceOf(Date);
      expect(await actionsFor(tx, shopId)).toEqual([
        { adminId, action: 'shop.approve', targetType: 'shop', memo: null },
      ]);
    });
  });

  it('반려하면 사유를 샵과 운영자 작업 기록에 같이 남긴다', async () => {
    await withRollback(async (tx) => {
      const { shopId } = await createTestShop(tx);
      const adminId = await createTestUser(tx);

      const seen = await seenShop(tx, shopId);
      const reason = '등록증이 흐려요';
      await reviewShop(tx, { shopId, adminId, seen, decision: 'reject', reason });
      expect(await readShopReviewStatus(tx, shopId)).toMatchObject({
        status: 'rejected',
        rejectionReason: '등록증이 흐려요',
      });
      expect(await actionsFor(tx, shopId)).toEqual([
        { adminId, action: 'shop.reject', targetType: 'shop', memo: '등록증이 흐려요' },
      ]);
    });
  });

  it('승인 대기가 아니면 바꾸지 않고 기록도 남기지 않는다. 없는 샵이면 SHOP_NOT_FOUND', async () => {
    await withRollback(async (tx) => {
      const adminId = await createTestUser(tx);
      for (const status of ['approved', 'rejected'] as const) {
        const { shopId } = await createTestShop(tx, { status });
        // 그사이 값까지 바뀌었어도 이미 심사한 것을 먼저 알린다(새로 봐도 다시 승인할 수 없다, AIREVIEW-14)
        const seen = { ...(await seenShop(tx, shopId)), category: 'nail_lash' };
        const result = await reviewShop(tx, { shopId, adminId, seen, decision: 'approve' });
        expect(result.ok === false && result.error.code).toBe('ALREADY_REVIEWED');
        expect((await shopRow(tx, shopId)).status).toBe(status);
        expect(await actionsFor(tx, shopId)).toEqual([]);
      }

      const missing = await reviewShop(tx, {
        shopId: crypto.randomUUID(),
        adminId,
        seen: null,
        decision: 'reject',
        reason: '사유',
      });
      expect(missing.ok === false && missing.error.code).toBe('SHOP_NOT_FOUND');
    });
  });

  describe('심사 화면을 연 사이 바뀐 값 (AIREVIEW-14)', () => {
    it.each<[string, Partial<typeof shops.$inferInsert>]>([
      ['업종', { category: 'nail_lash' }],
      ['상호', { businessName: '바꾼 상호' }],
      ['대표자', { representativeName: '바꾼 대표' }],
      ['사업자등록번호', { businessRegistrationNumber: '9999999999' }],
      ['개업일자', { openedOn: '2020-02-02' }],
      ['사업자등록증', { businessDocPath: 'test/newer.pdf' }],
      ['샵 이름', { name: '바꾼 이름' }],
      ['주소', { roadAddress: '경기 안산시 단원구 바꾼로 2' }],
      ['주소', { addressDetail: '바꾼 2층' }],
    ])(
      '%s 값이 바뀌었으면 승인도 반려도 하지 않고 무엇이 바뀌었는지 알린다. 새로 보면 승인된다',
      async (label, change) => {
        await withRollback(async (tx) => {
          const { shopId } = await createTestShop(tx);
          const adminId = await createTestUser(tx);
          const seen = await seenShop(tx, shopId);
          await tx.update(shops).set(change).where(eq(shops.id, shopId));

          const changed = {
            ok: false,
            error: {
              code: 'CHANGED_MEANWHILE',
              message: `그사이 바뀐 값이 있어요: ${label}. 새로 보고 다시 해 주세요`,
            },
          };
          const target = { shopId, adminId, seen };
          expect(await reviewShop(tx, { ...target, decision: 'approve' })).toEqual(changed);
          expect(await reviewShop(tx, { ...target, decision: 'reject', reason: '흐려요' })).toEqual(
            changed,
          );
          expect(await shopRow(tx, shopId)).toMatchObject({
            status: 'pending',
            rejectionReason: null,
            reviewedAt: null,
          });
          expect(await actionsFor(tx, shopId)).toEqual([]);

          const again = { shopId, adminId, seen: await seenShop(tx, shopId) };
          expect((await reviewShop(tx, { ...again, decision: 'approve' })).ok).toBe(true);
        });
      },
    );

    it('심사에서 견주지 않는 전화번호와 소개가 바뀐 것은 막지 않는다', async () => {
      await withRollback(async (tx) => {
        const { shopId } = await createTestShop(tx);
        const adminId = await createTestUser(tx);
        const seen = await seenShop(tx, shopId);
        await tx
          .update(shops)
          .set({ phone: '000-1111-2222', description: '고친 소개' })
          .where(eq(shops.id, shopId));
        const target = { shopId, adminId, seen };
        expect((await reviewShop(tx, { ...target, decision: 'approve' })).ok).toBe(true);
      });
    });

    it('본 값을 보내지 않았으면 승인하지 않는다', async () => {
      await withRollback(async (tx) => {
        const { shopId } = await createTestShop(tx);
        const adminId = await createTestUser(tx);
        const target = { shopId, adminId, seen: undefined };
        const result = await reviewShop(tx, { ...target, decision: 'approve' });
        expect(result.ok === false && result.error.code).toBe('CHANGED_MEANWHILE');
        expect((await shopRow(tx, shopId)).status).toBe('pending');
      });
    });
  });

  it('반려된 샵을 다시 신청하면 승인 대기로 돌리고 신청 시각을 새로 쓰고 지난 심사 결과를 지운다', async () => {
    await withRollback(async (tx) => {
      const adminId = await createTestUser(tx);
      const oldAppliedAt = new Date('2026-10-01T00:00:00Z');
      const { shopId } = await createTestShop(tx, {
        status: 'rejected',
        rejectionReason: '등록증이 흐려요',
        appliedAt: oldAppliedAt,
        reviewedAt: new Date('2026-10-02T00:00:00Z'),
        reviewedBy: adminId,
      });

      expect((await resubmitShop(tx, shopId)).ok).toBe(true);
      const row = await shopRow(tx, shopId);
      expect(row).toMatchObject({
        status: 'pending',
        rejectionReason: null,
        reviewedAt: null,
        reviewedBy: null,
      });
      expect(row.appliedAt.getTime()).toBeGreaterThan(oldAppliedAt.getTime());
    });
  });

  it('반려 상태가 아니면 다시 신청할 수 없다', async () => {
    await withRollback(async (tx) => {
      for (const status of ['pending', 'approved'] as const) {
        const { shopId } = await createTestShop(tx, { status });
        const result = await resubmitShop(tx, shopId);
        expect(result.ok === false && result.error.code).toBe('INVALID_STATUS');
        expect((await shopRow(tx, shopId)).status).toBe(status);
      }
    });
  });

  describe('등록증 파일을 지운 샵 (#723)', () => {
    const DOC = 'users/user-1/doc.jpg';

    it('반려하면서 지우면 경로에 지움 표시를 붙이고 작업 기록을 남긴다. 두 번 지우지 않는다', async () => {
      await withRollback(async (tx) => {
        const { shopId } = await createTestShop(tx, { businessDocPath: DOC });
        const other = await createTestShop(tx, { businessDocPath: 'users/user-2/doc.jpg' });
        const adminId = await createTestUser(tx);
        expect(await deleteRejectedShopDoc(tx, { shopId, adminId })).toBe(DOC);
        expect((await shopRow(tx, shopId)).businessDocPath).toBe(`deleted/${DOC}`);
        const record = {
          adminId,
          action: 'shop.business_doc_delete',
          targetType: 'shop',
          memo: null,
        };
        expect(await actionsFor(tx, shopId)).toEqual([record]);

        expect(await deleteRejectedShopDoc(tx, { shopId, adminId })).toBeNull();
        expect((await shopRow(tx, shopId)).businessDocPath).toBe(`deleted/${DOC}`);
        expect(await actionsFor(tx, shopId)).toEqual([record]);
        expect((await shopRow(tx, other.shopId)).businessDocPath).toBe('users/user-2/doc.jpg');
      });
    });

    it('승인할 수 없고(DOC_DELETED) 반려는 할 수 있다', async () => {
      await withRollback(async (tx) => {
        const { shopId } = await createTestShop(tx, { businessDocPath: `deleted/${DOC}` });
        const adminId = await createTestUser(tx);
        const target = { shopId, adminId, seen: await seenShop(tx, shopId) };
        const approved = await reviewShop(tx, { ...target, decision: 'approve' });
        expect(approved.ok === false && approved.error.code).toBe('DOC_DELETED');
        expect((await shopRow(tx, shopId)).status).toBe('pending');
        expect(await actionsFor(tx, shopId)).toEqual([]);
        const reject = { ...target, decision: 'reject', reason: '다시 올려 주세요' } as const;
        expect((await reviewShop(tx, reject)).ok).toBe(true);
      });
    });

    it('그대로는 다시 신청할 수 없고(DOC_REQUIRED), 새 등록증을 저장하면 할 수 있다', async () => {
      await withRollback(async (tx) => {
        const { shopId } = await createTestShop(tx, {
          status: 'rejected',
          rejectionReason: '뒷자리를 가려 주세요',
          businessDocPath: `deleted/${DOC}`,
        });
        const blocked = await resubmitShop(tx, shopId);
        expect(blocked.ok === false && blocked.error.code).toBe('DOC_REQUIRED');
        expect((await shopRow(tx, shopId)).status).toBe('rejected');

        await tx
          .update(shops)
          .set({ businessDocPath: `shops/${shopId}/new.jpg` })
          .where(eq(shops.id, shopId));
        expect((await resubmitShop(tx, shopId)).ok).toBe(true);
      });
    });
  });

  it('assertShopApproved는 승인된 샵만 통과시킨다', async () => {
    await withRollback(async (tx) => {
      const expected: Record<ShopStatus, boolean> = {
        pending: false,
        approved: true,
        rejected: false,
        withdrawn: false,
      };
      for (const [status, passes] of Object.entries(expected) as [ShopStatus, boolean][]) {
        const { shopId } = await createTestShop(tx, { status });
        const result = await assertShopApproved(shopId, tx);
        expect(result.ok).toBe(passes);
        if (!result.ok) expect(result.error.code).toBe('SHOP_NOT_APPROVED');
      }
    });
  });

  it('customerVisibleShop은 승인된 샵만 고른다', async () => {
    await withRollback(async (tx) => {
      const pending = await createTestShop(tx);
      const approved = await createTestShop(tx, { status: 'approved' });
      const rejected = await createTestShop(tx, { status: 'rejected' });

      const visible = await tx
        .select({ id: shops.id })
        .from(shops)
        .where(
          and(
            customerVisibleShop(),
            inArray(shops.id, [pending.shopId, approved.shopId, rejected.shopId]),
          ),
        );
      expect(visible).toEqual([{ id: approved.shopId }]);
    });
  });

  describe("등록증이 '가리기 대기'인 샵 (AIREVIEW-12, #907)", () => {
    const DOC = 'users/user-1/doc.jpg';
    const NOW = new Date('2026-12-21T09:00:00+09:00');
    /** path의 파일이 가리기를 기다리는 승인 대기 샵 */
    async function waitingShop(tx: TestTx, path: string) {
      const { shopId } = await createTestShop(tx, { businessDocPath: DOC });
      await recordBusinessDocIntake(tx, { shopId, path, wait: 'ai_unavailable', now: NOW });
      return { shopId, adminId: await createTestUser(tx), seen: await seenShop(tx, shopId) };
    }
    const waits = (tx: TestTx, shopId: string) =>
      tx.select().from(businessDocWaits).where(eq(businessDocWaits.shopId, shopId));

    it('운영자도 AI도 승인할 수 없고(DOC_MASKING), 반려는 할 수 있다', async () => {
      await withRollback(async (tx) => {
        const target = await waitingShop(tx, DOC);
        const approved = await reviewShop(tx, { ...target, decision: 'approve' });
        expect(approved.ok === false && approved.error.code).toBe('DOC_MASKING');
        expect(await autoApproveShop(tx, target.shopId)).toBe(false);
        expect((await shopRow(tx, target.shopId)).status).toBe('pending');
        expect(await actionsFor(tx, target.shopId)).toEqual([]);
        expect(await waits(tx, target.shopId)).toHaveLength(1);

        const reject = { ...target, decision: 'reject', reason: '다시 올려 주세요' } as const;
        expect((await reviewShop(tx, reject)).ok).toBe(true);
        // 반려해도 파일은 계속 가린다
        expect(await waits(tx, target.shopId)).toHaveLength(1);
      });
    });

    it.each([
      [
        '운영자가',
        async (tx: TestTx, shopId: string, adminId: string) =>
          (
            await reviewShop(tx, {
              shopId,
              adminId,
              seen: await seenShop(tx, shopId),
              decision: 'approve',
            })
          ).ok,
      ],
      ['AI가', async (tx: TestTx, shopId: string) => autoApproveShop(tx, shopId)],
    ])('예전 파일의 대기만 남았으면 %s 승인할 수 있고, 남은 줄은 지운다', async (_, approve) => {
      await withRollback(async (tx) => {
        const target = await waitingShop(tx, 'users/user-1/older.pdf');
        const other = await waitingShop(tx, DOC);
        expect(await approve(tx, target.shopId, target.adminId)).toBe(true);
        expect((await shopRow(tx, target.shopId)).status).toBe('approved');
        expect(await waits(tx, target.shopId)).toEqual([]);
        expect(await waits(tx, other.shopId)).toHaveLength(1);
      });
    });

    it('반려하면서 등록증 파일을 지우면 대기도 끝낸다', async () => {
      await withRollback(async (tx) => {
        const target = await waitingShop(tx, DOC);
        expect(await deleteRejectedShopDoc(tx, target)).toBe(DOC);
        expect(await waits(tx, target.shopId)).toEqual([]);
      });
    });
  });
});
