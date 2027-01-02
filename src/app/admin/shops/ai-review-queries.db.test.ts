// 운영자 입점 심사 화면의 AI 확인 조회(A-115)를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// 상세의 'AI 확인' 칸(selectShopAiReview)과 목록의 'AI 확인' 칸·'AI 자동 승인' 거르기(selectShopsForReview)가
// 지금 신청(신청 시각이 같은 심사 줄)만 보는지, 다시 신청하기 전의 심사나 다른 샵의 심사를 붙이지 않는지 본다.

import { afterAll, expect, it } from 'vitest';

import { shopReviews } from '@/db/schema';
import type { ShopReviewIssue, ShopReviewReadValues, ShopReviewResult } from '@/db/schema/shops';

import { createTestShop } from '../../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../../tests/db/test-db';
import { selectShopAiReview } from './ai-review-queries';
import type { ReviewFilter } from './list-params';
import { selectShopsForReview } from './queries';

const at = (iso: string) => new Date(iso);

const READ: ShopReviewReadValues = {
  businessRegistrationNumber: '1234567891',
  businessName: '테스트 미용실',
  representativeName: '김원장',
  openedOn: '2020-01-01',
  address: '경기도 안산시 단원구 테스트로 1',
  businessType: '서비스',
  businessItem: '미용업',
};

async function addReview(
  tx: TestTx,
  input: {
    shopId: string;
    appliedAt: Date;
    result: ShopReviewResult;
    issues?: ShopReviewIssue[];
    readValues?: ShopReviewReadValues | null;
    erasedAt?: Date | null;
  },
) {
  const readValues = input.readValues === undefined ? READ : input.readValues;
  await tx.insert(shopReviews).values({
    shopId: input.shopId,
    appliedAt: input.appliedAt,
    result: input.result,
    issues: input.issues ?? [],
    readValues,
    model: readValues ? 'claude-haiku-5-5' : null,
    checkedAt: at('2026-12-08T04:00:00Z'),
    erasedAt: input.erasedAt ?? null,
  });
}

/**
 * 샵 4곳: AI가 자동 승인한 샵, 운영자 확인으로 넘어간 샵, 자동 승인됐던 신청 뒤 다시 신청한 샵(지금 신청은 심사 전),
 * AI 심사 없이 운영자가 승인한 샵(이 기능 전 신청)
 */
async function seed(tx: TestTx) {
  const auto = await createTestShop(tx, {
    status: 'approved',
    appliedAt: at('2026-12-01T00:00:00Z'),
    reviewedAt: at('2026-12-01T00:01:00Z'),
  });
  await addReview(tx, {
    shopId: auto.shopId,
    appliedAt: at('2026-12-01T00:00:00Z'),
    result: 'auto_approved',
  });

  const needs = await createTestShop(tx, { appliedAt: at('2026-12-02T00:00:00Z') });
  await addReview(tx, {
    shopId: needs.shopId,
    appliedAt: at('2026-12-02T00:00:00Z'),
    result: 'needs_admin',
    issues: [{ code: 'representative_mismatch', applied: '김원장', document: '이원장' }],
  });

  const reapplied = await createTestShop(tx, { appliedAt: at('2026-12-05T00:00:00Z') });
  await addReview(tx, {
    shopId: reapplied.shopId,
    appliedAt: at('2026-11-20T00:00:00Z'),
    result: 'auto_approved',
  });

  const plain = await createTestShop(tx, {
    status: 'approved',
    appliedAt: at('2026-11-01T00:00:00Z'),
    reviewedAt: at('2026-11-02T00:00:00Z'),
  });
  return {
    auto: auto.shopId,
    needs: needs.shopId,
    reapplied: reapplied.shopId,
    plain: plain.shopId,
  };
}

describeDb('운영자 입점 심사의 AI 확인 조회 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('목록: AI 확인 칸은 지금 신청의 심사 결과(없으면 null), AI 자동 승인 거르기는 지금 신청을 자동 승인한 샵만', async () => {
    await withRollback(async (tx) => {
      const before = await selectShopsForReview(tx, { filter: 'ai_auto' });
      const shop = await seed(tx);
      const mine = new Set(Object.values(shop));
      const rows = async (filter: ReviewFilter) =>
        (await selectShopsForReview(tx, { filter })).rows
          .filter((row) => mine.has(row.shopId))
          .map((row) => [row.shopId, row.aiResult]);

      expect(await rows('ai_auto')).toEqual([[shop.auto, 'auto_approved']]);
      // 표 위의 수도 지금 신청을 자동 승인한 샵만 센다
      expect((await selectShopsForReview(tx, { filter: 'ai_auto' })).total).toBe(before.total + 1);
      // 승인 대기: 최근 신청 순이 아니라 오래 기다린 순
      expect(await rows('pending')).toEqual([
        [shop.needs, 'needs_admin'],
        [shop.reapplied, null],
      ]);
      expect(await rows('all')).toEqual([
        [shop.reapplied, null],
        [shop.needs, 'needs_admin'],
        [shop.auto, 'auto_approved'],
        [shop.plain, null],
      ]);
    });
  });

  it('상세: 지금 신청의 심사(결과·걸린 이유·읽은 값·모델·시각)만. 다시 신청하기 전 심사와 심사 없는 샵은 null', async () => {
    await withRollback(async (tx) => {
      const shop = await seed(tx);

      expect(await selectShopAiReview(tx, shop.auto)).toEqual({
        result: 'auto_approved',
        issues: [],
        readValues: READ,
        model: 'claude-haiku-5-5',
        checkedAt: at('2026-12-08T04:00:00Z'),
        erasedAt: null,
      });
      expect(await selectShopAiReview(tx, shop.needs)).toMatchObject({
        result: 'needs_admin',
        issues: [{ code: 'representative_mismatch', applied: '김원장', document: '이원장' }],
      });
      expect(await selectShopAiReview(tx, shop.reapplied)).toBeNull();
      expect(await selectShopAiReview(tx, shop.plain)).toBeNull();
    });
  });

  it('상세: 탈퇴 정리로 읽은 값을 지운 심사는 읽은 값 없이 지운 시각을 준다', async () => {
    await withRollback(async (tx) => {
      const erased = await createTestShop(tx, {
        status: 'rejected',
        rejectionReason: '등록증이 흐려요',
        appliedAt: at('2026-12-03T00:00:00Z'),
        reviewedAt: at('2026-12-03T01:00:00Z'),
      });
      await addReview(tx, {
        shopId: erased.shopId,
        appliedAt: at('2026-12-03T00:00:00Z'),
        result: 'needs_admin',
        issues: [{ code: 'doc_unreadable' }],
        readValues: null,
        erasedAt: at('2026-12-07T00:00:00Z'),
      });

      expect(await selectShopAiReview(tx, erased.shopId)).toMatchObject({
        result: 'needs_admin',
        issues: [{ code: 'doc_unreadable' }],
        readValues: null,
        model: null,
        erasedAt: at('2026-12-07T00:00:00Z'),
      });
    });
  });
});
