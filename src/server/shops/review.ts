'use server';

// 입점 심사 (연결 #13, Issue #50 2장, A-101·S-102). 원장님 승인 대기 화면(정민석)과 운영자 입점 승인 화면에서 부른다.
// 화면에서는 '@/server/shops/review'에서 가져온다. 승인·반려하면 원장님에게 알린다(shop.approved, shop.rejected, W16).

import { z } from 'zod';

import { getDb } from '@/db';
import { fail, ok, type Result } from '@/lib/result';
import { requireAdmin, requireShopMember, requireShopOwner } from '@/server/auth';
import { notifyShopReviewed } from '@/server/notifications/alerts';
import { removeBusinessDocFile } from '@/server/storage/business-doc-file';

import {
  deleteRejectedShopDoc,
  readShopReviewStatus,
  resubmitShop,
  reviewShop,
  SHOP_REVIEW_ERRORS,
  type ShopReviewStatus,
} from './review-store';

/** 내 샵의 심사 상태(승인 대기 화면, '매물 등록' 메뉴 잠금). 샵에 연결된 모두가 읽는다(S-415) */
export async function getShopReviewStatus(shopId: string): Promise<Result<ShopReviewStatus>> {
  const auth = await requireShopMember(shopId);
  if (!auth.ok) return auth;
  const review = await readShopReviewStatus(getDb(), shopId);
  if (!review) return fail('SHOP_NOT_FOUND', SHOP_REVIEW_ERRORS.SHOP_NOT_FOUND);
  return ok(review);
}

/**
 * 반려된 샵을 다시 신청한다(반려 → 승인 대기). 사업자 정보·등록증을 고치는 저장은 원장님 화면 함수에서 먼저 하고
 * 마지막에 이걸 부른다. 반려 상태가 아니면 INVALID_STATUS
 */
export async function resubmitShopForReview(shopId: string): Promise<Result<null>> {
  const auth = await requireShopOwner(shopId);
  if (!auth.ok) return auth;
  return resubmitShop(getDb(), shopId);
}

const shopIdSchema = z.uuid();

/**
 * 운영자: 승인 대기인 샵을 승인한다. seen은 심사 화면을 연 때의 값(SeenShopValues)이다.
 * 그사이 바뀌었으면 승인하지 않고 CHANGED_MEANWHILE(무엇이 바뀌었는지 문구에 담는다, AIREVIEW-14)
 */
export async function approveShop(shopId: string, seen: unknown): Promise<Result<null>> {
  const auth = await requireAdmin();
  if (!auth.ok) return auth;
  const parsed = shopIdSchema.safeParse(shopId);
  if (!parsed.success) return fail('SHOP_NOT_FOUND', SHOP_REVIEW_ERRORS.SHOP_NOT_FOUND);

  const db = getDb();
  const reviewed = await db.transaction((tx) =>
    reviewShop(tx, { shopId: parsed.data, adminId: auth.data.userId, seen, decision: 'approve' }),
  );
  if (reviewed.ok) {
    notifyShopReviewed(db, { shopId: parsed.data, decision: 'approve', reviewedAt: new Date() });
  }
  return reviewed;
}

const rejectSchema = z.object({
  shopId: shopIdSchema,
  reason: z.string().trim().min(1),
  deleteDoc: z.boolean().catch(false),
});

/**
 * 운영자: 승인 대기인 샵을 반려한다. 사유는 원장님 승인 대기 화면에 그대로 보인다.
 * seen은 승인과 같다. 그사이 바뀌었으면 반려하지도, 등록증을 지우지도 않고 CHANGED_MEANWHILE
 * options.deleteDoc이면 등록증 파일도 지운다(주민등록번호 뒷자리가 보이는 등록증, #723). 되돌릴 수 없고,
 * 원장님은 새 등록증을 올려야 다시 신청할 수 있다
 */
export async function rejectShop(
  shopId: string,
  reason: string,
  seen: unknown,
  options: { deleteDoc?: boolean } = {},
): Promise<Result<null>> {
  const auth = await requireAdmin();
  if (!auth.ok) return auth;
  const parsed = rejectSchema.safeParse({ shopId, reason, deleteDoc: options?.deleteDoc });
  if (!parsed.success) {
    return parsed.error.issues.some((issue) => issue.path[0] === 'shopId')
      ? fail('SHOP_NOT_FOUND', SHOP_REVIEW_ERRORS.SHOP_NOT_FOUND)
      : fail('REASON_REQUIRED', SHOP_REVIEW_ERRORS.REASON_REQUIRED);
  }

  const db = getDb();
  const target = { shopId: parsed.data.shopId, adminId: auth.data.userId };
  const { reviewed, docPath } = await db.transaction(async (tx) => {
    const reviewed = await reviewShop(tx, {
      ...target,
      seen,
      decision: 'reject',
      reason: parsed.data.reason,
    });
    const docPath =
      reviewed.ok && parsed.data.deleteDoc ? await deleteRejectedShopDoc(tx, target) : null;
    return { reviewed, docPath };
  });
  if (docPath) await removeBusinessDocFile(docPath);
  if (reviewed.ok) {
    notifyShopReviewed(db, {
      shopId: parsed.data.shopId,
      decision: 'reject',
      reviewedAt: new Date(),
    });
  }
  return reviewed;
}
