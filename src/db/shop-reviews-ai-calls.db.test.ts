// A-115 AI 입점 심사 결과(shop_reviews)·자동 승인 기록(admin_actions)·AI 호출 기록(ai_calls)(마이그레이션 0034, #660)을
// 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// - 심사 결과: 자동 승인 / 운영자 확인 둘만. 자동 승인이면 걸린 이유가 없고 운영자 확인이면 하나 이상. 걸린 이유는 배열,
//   읽은 값은 객체이고 있으면 모델도 있다. 지웠으면(erased_at) 읽은 값이 비어 있다. 같은 신청(샵·신청 시각)은 한 줄
// - 운영자 작업 기록: 처리한 운영자는 AI 자동 승인(shop.auto_approve)일 때만 비울 수 있다
// - AI 호출 기록: 목적은 메뉴판·등록증 둘, 실패면 실패 코드가 있고 성공이면 없다, 토큰은 0 이상(기본 0)
// 걸린 이유 코드의 종류와 읽은 값의 칸은 심사 함수가 본다(DB가 보지 않는다)

import { DrizzleQueryError, eq, sql } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import {
  AI_CALL_PURPOSES,
  adminActions,
  aiCalls,
  SHOP_AUTO_APPROVE_ACTION,
  SHOP_REVIEW_RESULTS,
  type ShopReviewReadValues,
  shopReviews,
  shops,
} from '@/db/schema';

import { createTestShop, createTestUser } from '../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../tests/db/test-db';

const APPLIED_AT = new Date('2026-11-01T09:00:00+09:00');
const CHECKED_AT = new Date('2026-11-01T09:01:00+09:00');
const MODEL = 'claude-haiku-5-5';

/** savepoint 안에서 돌려 실패한 DB 오류를 돌려준다. 성공하면 undefined */
async function failure(tx: TestTx, run: (t: TestTx) => Promise<unknown>): Promise<unknown> {
  try {
    await tx.transaction(async (t) => {
      await run(t);
    });
  } catch (error) {
    return error instanceof DrizzleQueryError ? error.cause : error;
  }
  return undefined;
}

const checkFailure = (constraint: string) => ({ code: '23514', constraint_name: constraint });

const READ_VALUES: ShopReviewReadValues = {
  businessRegistrationNumber: '000-00-00000',
  businessName: '테스트 미용실',
  representativeName: '테스트 원장',
  openedOn: '2026-01-01',
  address: '경기 안산시 단원구 테스트로 1',
  businessType: '서비스업',
  businessItem: '미용업',
};

/** 승인 대기 샵 하나와 그 원장님 id */
async function pendingShop(tx: TestTx) {
  const { shopId } = await createTestShop(tx);
  const [{ ownerId }] = await tx
    .select({ ownerId: shops.ownerId })
    .from(shops)
    .where(eq(shops.id, shopId));
  return { shopId, ownerId };
}

describeDb('AI 입점 심사 결과·자동 승인 기록·AI 호출 기록 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('심사 결과는 신청마다 한 줄이고, 자동 승인이면 걸린 이유가 없고 운영자 확인이면 하나 이상이다', async () => {
    expect(SHOP_REVIEW_RESULTS).toEqual(['auto_approved', 'needs_admin']);
    await withRollback(async (tx) => {
      const { shopId } = await pendingShop(tx);
      const [auto] = await tx
        .insert(shopReviews)
        .values({
          shopId,
          appliedAt: APPLIED_AT,
          result: 'auto_approved',
          readValues: READ_VALUES,
          model: MODEL,
          checkedAt: CHECKED_AT,
        })
        .returning();
      expect(auto).toMatchObject({ issues: [], readValues: READ_VALUES, erasedAt: null });

      // 다시 신청하면 새 줄(지난 심사가 남는다). AI가 실패해 읽은 값·모델이 없어도 걸린 이유와 함께 남는다
      const reapplied = new Date('2026-11-02T09:00:00+09:00');
      const [needsAdmin] = await tx
        .insert(shopReviews)
        .values({
          shopId,
          appliedAt: reapplied,
          result: 'needs_admin',
          issues: [{ code: 'ai_failed' }, { code: 'same_business_shops', count: 2 }],
          checkedAt: reapplied,
        })
        .returning();
      expect(needsAdmin).toMatchObject({ readValues: null, model: null });

      // 같은 신청을 두 번 심사하지 않는다
      expect(
        await failure(tx, (t) =>
          t.insert(shopReviews).values({
            shopId,
            appliedAt: APPLIED_AT,
            result: 'needs_admin',
            issues: [{ code: 'ai_limit' }],
            checkedAt: CHECKED_AT,
          }),
        ),
      ).toMatchObject({ code: '23505', constraint_name: 'shop_reviews_shop_id_applied_at_unique' });

      const base = { shopId, checkedAt: CHECKED_AT };
      let n = 0;
      // 칸마다 다른 신청 시각(같은 신청 막기에 걸리지 않게)
      const nextApplied = () => new Date(APPLIED_AT.getTime() + (n += 1) * 86_400_000 * 10);
      const insert = (values: Partial<typeof shopReviews.$inferInsert>) =>
        failure(tx, (t) =>
          t.insert(shopReviews).values({
            ...base,
            appliedAt: nextApplied(),
            result: 'needs_admin',
            issues: [{ code: 'ai_failed' }],
            ...values,
          }),
        );

      // 자동 승인인데 걸린 이유가 있음, 운영자 확인인데 걸린 이유가 없음
      expect(
        await insert({
          result: 'auto_approved',
          readValues: READ_VALUES,
          model: MODEL,
          issues: [{ code: 'address_mismatch' }],
        }),
      ).toMatchObject(checkFailure('shop_reviews_result_issues_check'));
      expect(await insert({ issues: [] })).toMatchObject(
        checkFailure('shop_reviews_result_issues_check'),
      );
      // 결과 값은 둘만(AI 실패는 결과가 아니라 걸린 이유)
      expect(
        await insert({ result: 'ai_failed' as (typeof SHOP_REVIEW_RESULTS)[number] }),
      ).toMatchObject(checkFailure('shop_reviews_result_check'));
      // 걸린 이유는 배열
      expect(
        await insert({ issues: sql`'{"code":"ai_failed"}'::jsonb` as unknown as [] }),
      ).toMatchObject(checkFailure('shop_reviews_issues_check'));
      // 읽은 값이 있으면 모델도 있고, 읽은 값은 객체
      expect(await insert({ readValues: READ_VALUES })).toMatchObject(
        checkFailure('shop_reviews_read_values_check'),
      );
      expect(
        await insert({
          readValues: sql`'[]'::jsonb` as unknown as ShopReviewReadValues,
          model: MODEL,
        }),
      ).toMatchObject(checkFailure('shop_reviews_read_values_check'));
      // 탈퇴 정리로 지웠으면 읽은 값이 비어 있다
      expect(
        await insert({ readValues: READ_VALUES, model: MODEL, erasedAt: CHECKED_AT }),
      ).toMatchObject(checkFailure('shop_reviews_erased_check'));
      expect(await insert({ model: MODEL, erasedAt: CHECKED_AT })).toBeUndefined();
    });
  });

  it('운영자 작업 기록의 처리한 운영자는 AI 자동 승인일 때만 비울 수 있다', async () => {
    expect(SHOP_AUTO_APPROVE_ACTION).toBe('shop.auto_approve');
    await withRollback(async (tx) => {
      const { shopId } = await pendingShop(tx);
      const [auto] = await tx
        .insert(adminActions)
        .values({
          adminId: null,
          action: SHOP_AUTO_APPROVE_ACTION,
          targetType: 'shop',
          targetId: shopId,
        })
        .returning();
      expect(auto).toMatchObject({ adminId: null, action: 'shop.auto_approve' });

      expect(
        await failure(tx, (t) =>
          t.insert(adminActions).values({
            adminId: null,
            action: 'shop.approve',
            targetType: 'shop',
            targetId: shopId,
          }),
        ),
      ).toMatchObject(checkFailure('admin_actions_admin_id_check'));

      // 운영자가 처리한 기록은 지금처럼 남는다
      const adminId = await createTestUser(tx);
      expect(
        await failure(tx, (t) =>
          t.insert(adminActions).values({
            adminId,
            action: 'shop.approve',
            targetType: 'shop',
            targetId: shopId,
          }),
        ),
      ).toBeUndefined();
    });
  });

  it('AI 호출 기록은 목적 둘, 실패면 실패 코드가 있고 성공이면 없으며, 토큰은 0 이상(기본 0)이다', async () => {
    expect(AI_CALL_PURPOSES).toEqual(['menu_photo', 'business_doc']);
    await withRollback(async (tx) => {
      const { ownerId } = await pendingShop(tx);
      const [ok] = await tx
        .insert(aiCalls)
        .values({ purpose: 'business_doc', ownerId, model: MODEL, ok: true })
        .returning();
      expect(ok).toMatchObject({ error: null, inputTokens: 0, outputTokens: 0 });
      const [failed] = await tx
        .insert(aiCalls)
        .values({
          purpose: 'menu_photo',
          ownerId,
          model: MODEL,
          ok: false,
          error: 'AI_UNAVAILABLE',
          inputTokens: 1200,
        })
        .returning();
      expect(failed).toMatchObject({ ok: false, error: 'AI_UNAVAILABLE', inputTokens: 1200 });

      const insert = (values: Partial<typeof aiCalls.$inferInsert>) =>
        failure(tx, (t) =>
          t
            .insert(aiCalls)
            .values({ purpose: 'menu_photo', ownerId, model: MODEL, ok: true, ...values }),
        );
      expect(await insert({ error: 'AI_UNREADABLE' })).toMatchObject(
        checkFailure('ai_calls_error_check'),
      );
      expect(await insert({ ok: false })).toMatchObject(checkFailure('ai_calls_error_check'));
      expect(await insert({ purpose: 'chat' as (typeof AI_CALL_PURPOSES)[number] })).toMatchObject(
        checkFailure('ai_calls_purpose_check'),
      );
      expect(await insert({ inputTokens: -1 })).toMatchObject(
        checkFailure('ai_calls_tokens_check'),
      );
      expect(await insert({ outputTokens: -1 })).toMatchObject(
        checkFailure('ai_calls_tokens_check'),
      );
    });
  });
});
