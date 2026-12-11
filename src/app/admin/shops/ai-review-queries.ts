// 운영자 입점 심사 상세의 'AI 확인' 칸(A-115, #660). 운영자 화면에서만 쓰는 조회라 이 폴더에 둔다.
// 화면(page)이 ensureAdminPage()로 관리자를 확인한 뒤 부른다. 읽기만 한다.

import 'server-only';

import { and, eq } from 'drizzle-orm';

import type { getDb } from '@/db';
import { shopReviews, shops } from '@/db/schema';
import type { ShopReviewIssue, ShopReviewReadValues, ShopReviewResult } from '@/db/schema/shops';

type DbReader = Pick<ReturnType<typeof getDb>, 'select'>;

export type ShopAiReview = {
  result: ShopReviewResult;
  issues: ShopReviewIssue[];
  /** AI가 등록증에서 읽은 값. AI를 부르지 않았거나 실패했거나 탈퇴 정리로 지웠으면 null */
  readValues: ShopReviewReadValues | null;
  model: string | null;
  checkedAt: Date;
  /** 탈퇴 정리로 읽은 값을 지운 시각(#154) */
  erasedAt: Date | null;
};

/**
 * 샵의 지금 신청(shops.applied_at과 신청 시각이 같은 줄)의 AI 심사. 없으면 null(AI 확인 안 됨:
 * 이 기능 전에 신청했거나, 심사가 중간에 멈췄거나, 심사 전에 운영자가 처리함)
 */
export async function selectShopAiReview(
  db: DbReader,
  shopId: string,
): Promise<ShopAiReview | null> {
  const [row] = await db
    .select({
      result: shopReviews.result,
      issues: shopReviews.issues,
      readValues: shopReviews.readValues,
      model: shopReviews.model,
      checkedAt: shopReviews.checkedAt,
      erasedAt: shopReviews.erasedAt,
    })
    .from(shopReviews)
    .innerJoin(
      shops,
      and(eq(shops.id, shopReviews.shopId), eq(shops.appliedAt, shopReviews.appliedAt)),
    )
    .where(eq(shopReviews.shopId, shopId));
  return row ?? null;
}
