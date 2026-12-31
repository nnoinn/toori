// 업종을 바꾼 샵의 다시 심사(A-115, AIREVIEW-13)를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// 한 테스트는 트랜잭션 하나라 now()가 같다. 신청 시각이 새로 써졌는지는 만들 때 적은 옛 시각과 비교한다.

import { and, eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';

import { adminActions, businessDocWaits, shopActions, shopReviews, shops } from '@/db/schema';
import type { ShopCategory } from '@/server/policy';

import { createTestShop, createTestUser, seenShop } from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../tests/db/test-db';
import { readShopForAiReview, saveShopReview } from './ai-review-store';
import { recordBusinessDocIntake } from './business-doc-wait-store';
import { reviewAgainForCategory } from './category-review';
import {
  assertShopApproved,
  autoApproveShop,
  readShopReviewStatus,
  resubmitShop,
  reviewShop,
} from './review-store';
import { customerVisibleShop } from './visibility';

const OLD = new Date('2026-12-01T00:00:00Z');
const OLD_REVIEW = new Date('2026-12-02T00:00:00Z');

const shopRow = async (tx: TestTx, shopId: string) =>
  (await tx.select().from(shops).where(eq(shops.id, shopId)))[0];

/** 샵과 그 원장님. 기본은 12월 1일에 신청해 2일에 승인된 미용실 */
async function shopWithOwner(tx: TestTx, shop: Parameters<typeof createTestShop>[1] = {}) {
  const adminId = await createTestUser(tx);
  const { shopId } = await createTestShop(tx, {
    status: 'approved',
    appliedAt: OLD,
    reviewedAt: OLD_REVIEW,
    reviewedBy: adminId,
    ...shop,
  });
  const { ownerId } = await shopRow(tx, shopId);
  return { shopId, adminId, actor: { shopId, ownerId, role: 'owner' } as const };
}

type Target = Awaited<ReturnType<typeof shopWithOwner>>;

/** 원장님 화면의 저장처럼 업종을 바꾸고 다시 심사하게 한다 */
async function changeCategory(tx: TestTx, { shopId, actor }: Target, to: ShopCategory) {
  const from = (await shopRow(tx, shopId)).category as ShopCategory;
  await tx.update(shops).set({ category: to }).where(eq(shops.id, shopId));
  return reviewAgainForCategory(tx, actor, { from, to });
}

const changesOf = (tx: TestTx, shopId: string) =>
  tx
    .select({
      actorOwnerId: shopActions.actorOwnerId,
      actorRole: shopActions.actorRole,
      targetType: shopActions.targetType,
      targetId: shopActions.targetId,
      detail: shopActions.detail,
    })
    .from(shopActions)
    .where(and(eq(shopActions.shopId, shopId), eq(shopActions.action, 'shop.category_change')));

const categoryBefore = async (tx: TestTx, shopId: string) =>
  (await readShopReviewStatus(tx, shopId))?.categoryBefore;

/** 운영자가 지금 심사 화면을 열어 보고 승인한다 */
const approve = async (tx: TestTx, { shopId, adminId }: Target) =>
  reviewShop(tx, { shopId, adminId, seen: await seenShop(tx, shopId), decision: 'approve' });

describeDb('업종을 바꾸면 다시 심사 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('승인된 샵은 승인 대기로 돌아가 손님에게 보이지 않고 매물을 올릴 수 없다. 누가 무엇으로 바꿨는지 남긴다', async () => {
    await withRollback(async (tx) => {
      const target = await shopWithOwner(tx);
      const { shopId, actor } = target;

      expect(await changeCategory(tx, target, 'nail_lash')).toBe(true);
      const row = await shopRow(tx, shopId);
      expect(row).toMatchObject({
        status: 'pending',
        category: 'nail_lash',
        rejectionReason: null,
        reviewedAt: null,
        reviewedBy: null,
        businessDocPath: 'test/business-doc.pdf',
      });
      expect(row.appliedAt.getTime()).toBeGreaterThan(OLD.getTime());
      expect((await assertShopApproved(shopId, tx)).ok).toBe(false);
      expect(
        await tx
          .select({ id: shops.id })
          .from(shops)
          .where(and(eq(shops.id, shopId), customerVisibleShop())),
      ).toEqual([]);
      expect(await changesOf(tx, shopId)).toEqual([
        {
          actorOwnerId: actor.ownerId,
          actorRole: 'owner',
          targetType: 'shop',
          targetId: shopId,
          detail: { from: 'hair', to: 'nail_lash', wasApproved: true },
        },
      ]);
      // 바꾸기 전 업종이 있으면 다시 심사, 없으면 처음 신청이다
      expect(await categoryBefore(tx, shopId)).toBe('hair');
    });
  });

  it('승인을 기다리는 샵은 신청 시각을 새로 써서 새 업종으로 다시 심사하고, 처음 신청인 것은 그대로다', async () => {
    await withRollback(async (tx) => {
      const target = await shopWithOwner(tx, {
        status: 'pending',
        reviewedAt: null,
        reviewedBy: null,
      });
      expect(await changeCategory(tx, target, 'nail_lash')).toBe(true);
      const row = await shopRow(tx, target.shopId);
      expect(row.status).toBe('pending');
      expect(row.appliedAt.getTime()).toBeGreaterThan(OLD.getTime());
      expect((await changesOf(tx, target.shopId)).map((change) => change.detail)).toEqual([
        { from: 'hair', to: 'nail_lash', wasApproved: false },
      ]);
      expect(await categoryBefore(tx, target.shopId)).toBeNull();
    });
  });

  it('반려된 샵은 기록만 남기고 그대로 둔다([고쳐서 다시 신청하기]를 눌러야 심사한다)', async () => {
    await withRollback(async (tx) => {
      const target = await shopWithOwner(tx, {
        status: 'rejected',
        rejectionReason: '등록증이 흐려요',
      });
      expect(await changeCategory(tx, target, 'nail_lash')).toBe(false);
      expect(await shopRow(tx, target.shopId)).toMatchObject({
        status: 'rejected',
        rejectionReason: '등록증이 흐려요',
        appliedAt: OLD,
        reviewedAt: OLD_REVIEW,
        reviewedBy: target.adminId,
      });
      expect(await changesOf(tx, target.shopId)).toHaveLength(1);
      expect(await categoryBefore(tx, target.shopId)).toBeNull();
    });
  });

  it('업종이 그대로거나 없는 샵이면 아무것도 하지 않는다', async () => {
    await withRollback(async (tx) => {
      const target = await shopWithOwner(tx);
      expect(await changeCategory(tx, target, 'hair')).toBe(false);
      expect(await shopRow(tx, target.shopId)).toMatchObject({
        status: 'approved',
        appliedAt: OLD,
      });
      expect(await changesOf(tx, target.shopId)).toEqual([]);

      const missing = { ...target.actor, shopId: crypto.randomUUID() };
      const change = { from: 'hair', to: 'nail_lash' } as const;
      expect(await reviewAgainForCategory(tx, missing, change)).toBe(false);
    });
  });

  it('탈퇴한 샵은 되살리지 않고 기록도 남기지 않는다', async () => {
    await withRollback(async (tx) => {
      const target = await shopWithOwner(tx, { status: 'withdrawn' });
      expect(await changeCategory(tx, target, 'nail_lash')).toBe(false);
      expect(await shopRow(tx, target.shopId)).toMatchObject({
        status: 'withdrawn',
        appliedAt: OLD,
      });
      expect(await changesOf(tx, target.shopId)).toEqual([]);
    });
  });

  it('다른 샵은 바꾸지 않는다', async () => {
    await withRollback(async (tx) => {
      const target = await shopWithOwner(tx);
      const other = await shopWithOwner(tx);
      await changeCategory(tx, target, 'nail_lash');
      expect(await shopRow(tx, other.shopId)).toMatchObject({ status: 'approved', appliedAt: OLD });
      // 다른 샵도 승인 대기여야 남의 기록을 읽지 않는지 볼 수 있다
      await tx.update(shops).set({ status: 'pending' }).where(eq(shops.id, other.shopId));
      expect(await categoryBefore(tx, other.shopId)).toBeNull();
    });
  });

  it('업종을 바꾼 저장이 실패하면 상태와 기록도 같이 되돌아간다', async () => {
    await withRollback(async (tx) => {
      const target = await shopWithOwner(tx);
      const failed = tx.transaction(async (save) => {
        await changeCategory(save, target, 'nail_lash');
        throw new Error('저장 실패');
      });
      await expect(failed).rejects.toThrow('저장 실패');
      expect(await shopRow(tx, target.shopId)).toMatchObject({
        status: 'approved',
        category: 'hair',
        appliedAt: OLD,
      });
      expect(await changesOf(tx, target.shopId)).toEqual([]);
    });
  });

  it('심사 중에 업종을 또 바꾸거나 반려된 뒤 다시 신청해도 승인됐을 때의 업종을 준다. 다시 승인되면 null', async () => {
    await withRollback(async (tx) => {
      const target = await shopWithOwner(tx);
      const { shopId, adminId } = target;
      await changeCategory(tx, target, 'nail_lash');
      await changeCategory(tx, target, 'hair');
      expect(await categoryBefore(tx, shopId)).toBe('hair');

      const seen = await seenShop(tx, shopId);
      await reviewShop(tx, { shopId, adminId, seen, decision: 'reject', reason: '업종이 달라요' });
      expect(await categoryBefore(tx, shopId)).toBe('hair');
      expect((await resubmitShop(tx, shopId)).ok).toBe(true);
      expect(await categoryBefore(tx, shopId)).toBe('hair');

      expect((await approve(tx, target)).ok).toBe(true);
      expect(await categoryBefore(tx, shopId)).toBeNull();
    });
  });

  it('승인과 업종 바꾸기를 되풀이하면 마지막에 승인됐을 때의 업종을 준다', async () => {
    await withRollback(async (tx) => {
      const target = await shopWithOwner(tx, { category: 'nail_lash' });
      const { shopId, actor } = target;
      // 예전에 미용실에서 네일로 바꿔 승인받은 기록
      await tx.insert(shopActions).values({
        shopId,
        actorOwnerId: actor.ownerId,
        actorRole: 'owner',
        action: 'shop.category_change',
        targetType: 'shop',
        targetId: shopId,
        detail: { from: 'hair', to: 'nail_lash', wasApproved: true },
        createdAt: OLD,
      });
      expect(await categoryBefore(tx, shopId)).toBeNull();
      await changeCategory(tx, target, 'hair');
      expect(await categoryBefore(tx, shopId)).toBe('nail_lash');
    });
  });

  it('AI가 읽는 사이 업종을 바꾸면 예전 업종의 심사로는 승인하지 않고, 새 업종으로 다시 심사한다', async () => {
    await withRollback(async (tx) => {
      const target = await shopWithOwner(tx, {
        status: 'pending',
        reviewedAt: null,
        reviewedBy: null,
      });
      const { shopId } = target;
      const read = async () => {
        const shop = await readShopForAiReview(tx, shopId);
        if (!shop) throw new Error('샵이 없어요');
        return shop;
      };
      const save = ({ appliedAt, applied, businessDocPath }: Awaited<ReturnType<typeof read>>) =>
        saveShopReview(tx, {
          shopId,
          appliedAt,
          checked: { applied, businessDocPath },
          readValues: null,
          model: null,
          issues: [],
          autoApprove: true,
        });

      const before = await read();
      await changeCategory(tx, target, 'nail_lash');
      expect(await save(before)).toEqual({ result: 'needs_admin' });
      expect((await shopRow(tx, shopId)).status).toBe('pending');

      const again = await read();
      expect(again).toMatchObject({ reviewed: false, applied: { category: 'nail_lash' } });
      expect(await save(again)).toEqual({ result: 'auto_approved' });
      expect((await shopRow(tx, shopId)).status).toBe('approved');
      expect(
        await tx
          .select({ id: shopReviews.id })
          .from(shopReviews)
          .where(eq(shopReviews.shopId, shopId)),
      ).toHaveLength(2);
      expect(
        await tx
          .select({ action: adminActions.action })
          .from(adminActions)
          .where(eq(adminActions.targetId, shopId)),
      ).toEqual([{ action: 'shop.auto_approve' }]);
    });
  });

  describe("새 등록증이 '가리기 대기'일 때(#907)", () => {
    const NEW_DOC = 'shops/test/new-doc.jpg';
    const waitFor = (tx: TestTx, shopId: string) =>
      recordBusinessDocIntake(tx, { shopId, path: NEW_DOC, wait: 'ai_limit', now: OLD_REVIEW });
    const waitsOf = (tx: TestTx, shopId: string) =>
      tx
        .select({ path: businessDocWaits.path })
        .from(businessDocWaits)
        .where(eq(businessDocWaits.shopId, shopId));

    it('승인된 샵이면 새 등록증을 지금 등록증으로 옮기고, 가릴 때까지 승인되지 않는다', async () => {
      await withRollback(async (tx) => {
        const target = await shopWithOwner(tx);
        const { shopId } = target;
        await waitFor(tx, shopId);
        await changeCategory(tx, target, 'nail_lash');

        expect((await shopRow(tx, shopId)).businessDocPath).toBe(NEW_DOC);
        const approved = await approve(tx, target);
        expect(approved.ok === false && approved.error.code).toBe('DOC_MASKING');
        expect(await autoApproveShop(tx, shopId)).toBe(false);
        expect(await waitsOf(tx, shopId)).toEqual([{ path: NEW_DOC }]);
      });
    });

    it('끝내 가리지 못해 지운 등록증이면 예전 등록증을 그대로 쓴다', async () => {
      await withRollback(async (tx) => {
        const target = await shopWithOwner(tx);
        const { shopId } = target;
        await waitFor(tx, shopId);
        await tx
          .update(businessDocWaits)
          .set({ path: null, nextTryAt: null, gaveUpAt: OLD_REVIEW })
          .where(eq(businessDocWaits.shopId, shopId));
        await changeCategory(tx, target, 'nail_lash');
        expect((await shopRow(tx, shopId)).businessDocPath).toBe('test/business-doc.pdf');
        expect((await approve(tx, target)).ok).toBe(true);
      });
    });

    it('승인 대기인 샵이 그 뒤 다른 등록증을 냈으면 낡은 대기 등록증으로 되돌리지 않는다', async () => {
      await withRollback(async (tx) => {
        const target = await shopWithOwner(tx, {
          status: 'pending',
          reviewedAt: null,
          reviewedBy: null,
        });
        await waitFor(tx, target.shopId);
        await changeCategory(tx, target, 'nail_lash');
        expect((await shopRow(tx, target.shopId)).businessDocPath).toBe('test/business-doc.pdf');
      });
    });
  });
});
