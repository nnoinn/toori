// 입점 심사 상태 읽기·바꾸기 (DB, 연결 #13, Issue #50 2장, A-101·S-102). 서버에서만 부른다.
// 화면이 부르는 'use server' 함수(review.ts)가 권한·입력을 확인한 뒤 이 함수들을 부른다.
// 'use server' 파일에서 내보내는 함수는 화면에서 바로 부를 수 있으므로, db를 받거나 권한 확인이 없는 함수는 여기에 둔다.

import 'server-only';

import { and, eq, not, notLike, sql } from 'drizzle-orm';

import { getDb } from '@/db';
import { adminActions, shops } from '@/db/schema';
import { SHOP_AUTO_APPROVE_ACTION } from '@/db/schema/admin';
import type { ShopStatus } from '@/db/schema/shops';
import { fail, ok, type Result } from '@/lib/result';
import type { ShopCategory } from '@/server/policy';
import { markBusinessDocDeleted } from '@/server/storage/business-doc-file';
import { DELETED_DOC_PREFIX } from '@/server/storage/paths';

import { clearShopDocWait, docIsWaiting, isShopDocWaiting } from './business-doc-wait-store';
import { categoryBeforeReview } from './category-review';
import {
  SEEN_VALUES_CHANGED,
  SEEN_VALUES_CHANGED_MESSAGE,
  type SeenShopValues,
  seenValuesChanged,
} from './seen-values-rules';

type Db = Pick<ReturnType<typeof getDb>, 'select' | 'insert' | 'update' | 'delete'>;

/** 실패 코드와 화면 문구(#50 2장) */
export const SHOP_REVIEW_ERRORS = {
  SHOP_NOT_APPROVED: '입점 승인 후에 매물을 올릴 수 있어요',
  INVALID_STATUS: '지금은 이 작업을 할 수 없어요',
  /** 운영자가 승인·반려를 누르기 전에 다른 창이나 AI가 먼저 처리했다 */
  ALREADY_REVIEWED: '이미 승인하거나 반려한 신청이에요. 화면을 새로 고쳐 확인해 주세요',
  REASON_REQUIRED: '반려 사유를 입력해 주세요',
  SHOP_NOT_FOUND: '샵을 찾을 수 없어요',
  /** 운영자: 등록증 파일을 지운 샵을 승인하려 할 때 */
  DOC_DELETED: '등록증 파일을 지워서 승인할 수 없어요. 새 등록증을 올려 달라고 반려해 주세요',
  /** 운영자: 등록증이 아직 '가리기 대기'인 샵을 승인하려 할 때(A-115, #907) */
  DOC_MASKING: '새 등록증을 확인하고 있어요. 확인이 끝나면 승인할 수 있어요',
  /** 원장님: 파일을 지운 등록증 그대로 다시 신청하려 할 때 */
  DOC_REQUIRED: '앞서 낸 사업자등록증 파일은 지웠어요. 새 등록증을 올려 주세요',
} as const;

/** 등록증 파일이 남아 있는 샵(A-115 #723, '지움' 표시가 없음) */
const docNotDeleted = notLike(shops.businessDocPath, `${DELETED_DOC_PREFIX}%`);

export type ShopReviewStatus = {
  status: ShopStatus;
  rejectionReason: string | null;
  /** 입점 신청(다시 신청, 업종을 바꿔 다시 심사 포함) 시각 */
  appliedAt: Date;
  /** 승인·반려한 시각. 승인 대기면 null */
  reviewedAt: Date | null;
  /**
   * 승인된 뒤 업종을 바꿔서 다시 심사받는 샵이면(반려됐을 때 포함) 바꾸기 전 업종. 처음 신청이거나 승인된 샵이면 null.
   * 화면이 '처음 신청'과 '업종을 바꿔 다시 심사'를 가를 때 쓴다(AIREVIEW-13)
   */
  categoryBefore: ShopCategory | null;
};

/** 샵의 심사 상태. 샵이 없으면 null */
export async function readShopReviewStatus(
  db: Pick<Db, 'select'>,
  shopId: string,
): Promise<ShopReviewStatus | null> {
  const [row] = await db
    .select({
      status: shops.status,
      rejectionReason: shops.rejectionReason,
      appliedAt: shops.appliedAt,
      reviewedAt: shops.reviewedAt,
      categoryBefore: categoryBeforeReview(db),
    })
    .from(shops)
    .where(eq(shops.id, shopId));
  // status는 DB 제약(shops_status_check)으로 세 값만 들어간다
  return row ? { ...row, status: row.status as ShopStatus } : null;
}

/**
 * 승인된 샵인지 확인한다. 매물 등록·수정·마감·재등록 서버 함수에서 requireShopOwner 다음에 부른다(#50 3장).
 * 그 함수의 트랜잭션 안에서 확인하려면 tx를 넘긴다
 */
export async function assertShopApproved(
  shopId: string,
  db: Pick<Db, 'select'> = getDb(),
): Promise<Result<null>> {
  const review = await readShopReviewStatus(db, shopId);
  if (review?.status !== 'approved') {
    return fail('SHOP_NOT_APPROVED', SHOP_REVIEW_ERRORS.SHOP_NOT_APPROVED);
  }
  return ok(null);
}

/**
 * 심사 화면에서 보는 값의 지금 값과 심사 상태. 승인·반려하는 트랜잭션에서 샵 줄을 잠그고 읽는다. 샵이 없으면 null
 */
async function lockSeenValues(
  tx: Pick<Db, 'select'>,
  shopId: string,
): Promise<{ status: string; values: SeenShopValues } | null> {
  const [row] = await tx
    .select({
      status: shops.status,
      values: {
        category: shops.category,
        businessName: shops.businessName,
        representativeName: shops.representativeName,
        businessRegistrationNumber: shops.businessRegistrationNumber,
        openedOn: shops.openedOn,
        businessDocPath: shops.businessDocPath,
        shopName: shops.name,
        roadAddress: shops.roadAddress,
        addressDetail: shops.addressDetail,
      },
    })
    .from(shops)
    .where(eq(shops.id, shopId))
    .for('update');
  return row ?? null;
}

/**
 * 승인 대기인 샵을 승인·반려하고 운영자 작업 기록(admin_actions)을 남긴다. 트랜잭션 안에서 부른다.
 * seen은 운영자가 심사 화면을 연 때의 값이다. 그사이 원장님이 고쳐서 지금 값과 다르면 아무것도 바꾸지 않고
 * CHANGED_MEANWHILE로 새로고침하라고 알린다(AIREVIEW-14). 반려도 막는다(고친 신청을 예전 이유로 반려하거나 새 등록증을 지우지 않게).
 * 등록증 파일을 지운 샵(DOC_DELETED)과 아직 가리지 않은 샵(DOC_MASKING)은 승인하지 않는다. 승인된 샵에는 가린 등록증이 늘 있다.
 * 승인 대기일 때만 바꾸는 조건을 저장 문장에 넣어서, 운영자 둘이 동시에 처리해도 한 번만 바뀐다
 */
export async function reviewShop(
  tx: Db,
  input: { shopId: string; adminId: string; seen: unknown } & (
    { decision: 'approve' } | { decision: 'reject'; reason: string }
  ),
): Promise<Result<null>> {
  const rejected = input.decision === 'reject';
  // 먼저 잠근다. 원장님이 저장하는 중이면 그 저장이 끝난 뒤의 값과 '가리기 대기'까지 보고 정한다(#907)
  const locked = await lockSeenValues(tx, input.shopId);
  if (locked?.status === 'pending' && seenValuesChanged(locked.values, input.seen)) {
    return fail(SEEN_VALUES_CHANGED, SEEN_VALUES_CHANGED_MESSAGE);
  }
  const [updated] = await tx
    .update(shops)
    .set({
      status: rejected ? 'rejected' : 'approved',
      rejectionReason: rejected ? input.reason : null,
      reviewedAt: sql`now()`,
      reviewedBy: input.adminId,
    })
    .where(
      and(
        eq(shops.id, input.shopId),
        eq(shops.status, 'pending'),
        rejected ? undefined : docNotDeleted,
        rejected ? undefined : not(docIsWaiting(tx)),
      ),
    )
    .returning({ id: shops.id });
  if (!updated) {
    const current = await readShopReviewStatus(tx, input.shopId);
    if (!current) return fail('SHOP_NOT_FOUND', SHOP_REVIEW_ERRORS.SHOP_NOT_FOUND);
    if (current.status !== 'pending') {
      return fail('ALREADY_REVIEWED', SHOP_REVIEW_ERRORS.ALREADY_REVIEWED);
    }
    return (await isShopDocWaiting(tx, input.shopId))
      ? fail('DOC_MASKING', SHOP_REVIEW_ERRORS.DOC_MASKING)
      : fail('DOC_DELETED', SHOP_REVIEW_ERRORS.DOC_DELETED);
  }
  // 남은 줄은 지금 등록증이 아닌 예전 파일의 대기다. 승인된 샵에서는 '바꿀 새 등록증'으로 보이므로 지운다
  if (!rejected) await clearShopDocWait(tx, input.shopId);

  await tx.insert(adminActions).values({
    adminId: input.adminId,
    action: rejected ? 'shop.reject' : 'shop.approve',
    targetType: 'shop',
    targetId: input.shopId,
    memo: rejected ? input.reason : null,
  });
  return ok(null);
}

/**
 * 반려하면서 등록증 파일도 지운다(A-101, 12/16 nnoinn, #723). 샵에 '지움'으로 표시하고 운영자 작업 기록을 남긴 뒤 지울 파일의 경로를 준다.
 * reviewShop과 같은 트랜잭션에서 부르고, 파일은 트랜잭션이 끝난 뒤 지운다. 이미 지웠으면 기록하지 않고 null
 */
export async function deleteRejectedShopDoc(
  tx: Db,
  input: { shopId: string; adminId: string },
): Promise<string | null> {
  const path = await markBusinessDocDeleted(tx, input.shopId);
  if (!path) return null;
  await tx.insert(adminActions).values({
    adminId: input.adminId,
    action: 'shop.business_doc_delete',
    targetType: 'shop',
    targetId: input.shopId,
    memo: null,
  });
  return path;
}

/**
 * AI 입점 심사(A-115)의 자동 승인. 운영자 승인(reviewShop)과 같게 승인하되 처리한 운영자를 비우고,
 * 운영자 작업 기록에 처리한 사람 없이 shop.auto_approve로 남긴다(#660 12/7). 트랜잭션 안에서 부른다.
 * 승인 대기이고 등록증이 '가리기 대기'가 아닐 때만 바꾸고, 바꿨으면 true
 */
export async function autoApproveShop(tx: Db, shopId: string): Promise<boolean> {
  const [updated] = await tx
    .update(shops)
    .set({ status: 'approved', rejectionReason: null, reviewedAt: sql`now()`, reviewedBy: null })
    .where(and(eq(shops.id, shopId), eq(shops.status, 'pending'), not(docIsWaiting(tx))))
    .returning({ id: shops.id });
  if (!updated) return false;
  await clearShopDocWait(tx, shopId);
  await tx.insert(adminActions).values({
    adminId: null,
    action: SHOP_AUTO_APPROVE_ACTION,
    targetType: 'shop',
    targetId: shopId,
    memo: null,
  });
  return true;
}

/**
 * 반려된 샵을 다시 승인 대기로 돌리고 신청 시각을 새로 쓴다(#13 Q16).
 * 지난 반려 사유·심사 시각은 지운다(반려 이력은 admin_actions에 사유와 함께 남아 있다).
 * 등록증 파일을 지운 샵은 새 등록증을 저장해야 다시 신청할 수 있다(DOC_REQUIRED, #723)
 */
export async function resubmitShop(
  db: Pick<Db, 'select' | 'update'>,
  shopId: string,
): Promise<Result<null>> {
  const [updated] = await db
    .update(shops)
    .set({
      status: 'pending',
      appliedAt: sql`now()`,
      rejectionReason: null,
      reviewedAt: null,
      reviewedBy: null,
    })
    .where(and(eq(shops.id, shopId), eq(shops.status, 'rejected'), docNotDeleted))
    .returning({ id: shops.id });
  if (updated) return ok(null);
  const current = await readShopReviewStatus(db, shopId);
  return current?.status === 'rejected'
    ? fail('DOC_REQUIRED', SHOP_REVIEW_ERRORS.DOC_REQUIRED)
    : fail('INVALID_STATUS', SHOP_REVIEW_ERRORS.INVALID_STATUS);
}
