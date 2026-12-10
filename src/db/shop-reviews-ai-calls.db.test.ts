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

/** 운영자 확인 필요 심사 한 줄의 값(걸린 이유 하나, 읽은 값·모델 없음). 바꿀 값만 넘긴다 */
function needsAdminReview(
  shopId: string,
  appliedAt: Date,
  values: Partial<typeof shopReviews.$inferInsert> = {},
): typeof shopReviews.$inferInsert {
  return {
    shopId,
    appliedAt,
    result: 'needs_admin',
    issues: [{ code: 'ai_failed' }],
    checkedAt: CHECKED_AT,
    ...values,
  };
}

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

  // 각 테스트는 check 하나만 보고, 넣는 줄은 다른 check를 모두 통과하게 만든다

  it('심사 결과는 신청마다 한 줄이다(다시 신청하면 새 줄, 걸린 이유는 빈 목록이 기본)', async () => {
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

      // AI가 실패해 읽은 값·모델이 없어도 걸린 이유와 함께 남는다
      const reapplied = new Date('2026-11-02T09:00:00+09:00');
      const [needsAdmin] = await tx
        .insert(shopReviews)
        .values(
          needsAdminReview(shopId, reapplied, {
            issues: [{ code: 'ai_failed' }, { code: 'same_business_shops', count: 2 }],
          }),
        )
        .returning();
      expect(needsAdmin).toMatchObject({ readValues: null, model: null });
      expect(
        await tx.select().from(shopReviews).where(eq(shopReviews.shopId, shopId)),
      ).toHaveLength(2);
    });
  });

  it('같은 신청(샵·신청 시각)은 한 번만 심사한다', async () => {
    await withRollback(async (tx) => {
      const { shopId } = await pendingShop(tx);
      await tx.insert(shopReviews).values(needsAdminReview(shopId, APPLIED_AT));
      expect(
        await failure(tx, (t) =>
          t
            .insert(shopReviews)
            .values(needsAdminReview(shopId, APPLIED_AT, { issues: [{ code: 'ai_limit' }] })),
        ),
      ).toMatchObject({ code: '23505', constraint_name: 'shop_reviews_shop_id_applied_at_unique' });
    });
  });

  it('자동 승인이면 걸린 이유가 없고, 운영자 확인이면 하나 이상이다', async () => {
    await withRollback(async (tx) => {
      const { shopId } = await pendingShop(tx);
      expect(
        await failure(tx, (t) =>
          t.insert(shopReviews).values(
            needsAdminReview(shopId, APPLIED_AT, {
              result: 'auto_approved',
              readValues: READ_VALUES,
              model: MODEL,
              issues: [{ code: 'address_mismatch' }],
            }),
          ),
        ),
      ).toMatchObject(checkFailure('shop_reviews_result_issues_check'));
      expect(
        await failure(tx, (t) =>
          t.insert(shopReviews).values(needsAdminReview(shopId, APPLIED_AT, { issues: [] })),
        ),
      ).toMatchObject(checkFailure('shop_reviews_result_issues_check'));
    });
  });

  it('결과는 자동 승인·운영자 확인 둘만이다(AI 실패는 결과가 아니라 걸린 이유)', async () => {
    await withRollback(async (tx) => {
      const { shopId } = await pendingShop(tx);
      expect(
        await failure(tx, (t) =>
          t.insert(shopReviews).values(
            needsAdminReview(shopId, APPLIED_AT, {
              result: 'ai_failed' as (typeof SHOP_REVIEW_RESULTS)[number],
            }),
          ),
        ),
      ).toMatchObject(checkFailure('shop_reviews_result_check'));
    });
  });

  it('걸린 이유는 배열이다', async () => {
    await withRollback(async (tx) => {
      const { shopId } = await pendingShop(tx);
      expect(
        await failure(tx, (t) =>
          t.insert(shopReviews).values(
            needsAdminReview(shopId, APPLIED_AT, {
              issues: sql`'{"code":"ai_failed"}'::jsonb` as unknown as [],
            }),
          ),
        ),
      ).toMatchObject(checkFailure('shop_reviews_issues_check'));
    });
  });

  it('읽은 값은 객체이고, 있으면 모델도 있다', async () => {
    await withRollback(async (tx) => {
      const { shopId } = await pendingShop(tx);
      expect(
        await failure(tx, (t) =>
          t
            .insert(shopReviews)
            .values(needsAdminReview(shopId, APPLIED_AT, { readValues: READ_VALUES })),
        ),
      ).toMatchObject(checkFailure('shop_reviews_read_values_check'));
      expect(
        await failure(tx, (t) =>
          t.insert(shopReviews).values(
            needsAdminReview(shopId, APPLIED_AT, {
              readValues: sql`'[]'::jsonb` as unknown as ShopReviewReadValues,
              model: MODEL,
            }),
          ),
        ),
      ).toMatchObject(checkFailure('shop_reviews_read_values_check'));
    });
  });

  it('탈퇴 정리로 지웠으면 읽은 값이 비어 있다', async () => {
    await withRollback(async (tx) => {
      const { shopId } = await pendingShop(tx);
      expect(
        await failure(tx, (t) =>
          t.insert(shopReviews).values(
            needsAdminReview(shopId, APPLIED_AT, {
              readValues: READ_VALUES,
              model: MODEL,
              erasedAt: CHECKED_AT,
            }),
          ),
        ),
      ).toMatchObject(checkFailure('shop_reviews_erased_check'));
      // 읽은 값을 비우고 걸린 이유는 코드만 남긴 줄은 된다
      expect(
        await failure(tx, (t) =>
          t
            .insert(shopReviews)
            .values(needsAdminReview(shopId, APPLIED_AT, { model: MODEL, erasedAt: CHECKED_AT })),
        ),
      ).toBeUndefined();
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

  it('AI 호출 기록은 성공·실패를 남기고 토큰은 0이 기본이다', async () => {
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
    });
  });

  it('AI 호출이 실패면 실패 코드가 있고, 성공이면 없다', async () => {
    await withRollback(async (tx) => {
      const { ownerId } = await pendingShop(tx);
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
    });
  });

  it('AI 호출 목적은 메뉴판·등록증 둘만이다', async () => {
    await withRollback(async (tx) => {
      const { ownerId } = await pendingShop(tx);
      expect(
        await failure(tx, (t) =>
          t.insert(aiCalls).values({
            purpose: 'chat' as (typeof AI_CALL_PURPOSES)[number],
            ownerId,
            model: MODEL,
            ok: true,
          }),
        ),
      ).toMatchObject(checkFailure('ai_calls_purpose_check'));
    });
  });

  it('AI 호출 토큰은 0 이상이다', async () => {
    await withRollback(async (tx) => {
      const { ownerId } = await pendingShop(tx);
      const insert = (values: Partial<typeof aiCalls.$inferInsert>) =>
        failure(tx, (t) =>
          t
            .insert(aiCalls)
            .values({ purpose: 'menu_photo', ownerId, model: MODEL, ok: true, ...values }),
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
