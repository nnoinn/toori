// AI 입점 심사(A-115, #660) 읽기·저장 (DB). 서버에서만 부른다. 심사 흐름(ai-review.ts)이 부른다.
// - readShopForAiReview: 심사할 신청과 같은 번호 샵·원장님 사정 취소·반려 횟수를 읽는다
// - saveShopReview: 샵 줄을 잠그고 결정해서 shop_reviews에 한 줄 남기고, 모두 맞으면 자동 승인한다
// 신청 시각은 DB 값 그대로(마이크로초까지) 글자로 주고받는다. JS Date는 밀리초까지라 shops.applied_at과 같은 값을 남기지 못해서다.

import 'server-only';

import { and, count, eq, exists, inArray, ne, sql } from 'drizzle-orm';

import type { getDb } from '@/db';
import { adminActions, reservations, shopReviews, shops, slots } from '@/db/schema';
import type { ShopReviewIssue, ShopReviewReadValues, ShopReviewResult } from '@/db/schema/shops';
import type { ShopCategory } from '@/server/policy';

import { decideShopReview } from './ai-review-rules';
import type { AppliedBusinessInfo } from './business-doc-ai';
import { isShopDocWaiting } from './business-doc-wait-store';
import { autoApproveShop } from './review-store';

type Db = Pick<ReturnType<typeof getDb>, 'select' | 'insert' | 'update' | 'delete'>;
type DbReader = Pick<Db, 'select'>;

/** 사업자등록번호를 숫자만 남겨 비교한다(시드처럼 하이픈을 넣어 저장된 번호도 같은 번호로 본다, #601) */
const digitsOf = (column: typeof shops.businessRegistrationNumber) =>
  sql`regexp_replace(${column}, '[^0-9]', '', 'g')`;

export type ShopForAiReview = {
  shopId: string;
  ownerId: string;
  status: string;
  /** 신청 시각(shops.applied_at)을 DB 글자 그대로. 저장할 때 이 신청인지 볼 때 쓴다 */
  appliedAt: string;
  /** 이 신청을 이미 심사했는지(shop_reviews에 같은 신청 시각 줄이 있음) */
  reviewed: boolean;
  businessDocPath: string | null;
  applied: AppliedBusinessInfo;
  ntsCheck: string | null;
  sigunguCode: string;
  /** 화면에 보일 지역 이름. 예: '경기 안산시 단원구' */
  region: string;
  sameBusinessShopCount: number;
  ownerFaultCount: number;
  rejectedCount: number;
};

/** 심사할 샵. 없으면 null */
export async function readShopForAiReview(
  db: DbReader,
  shopId: string,
): Promise<ShopForAiReview | null> {
  const [shop] = await db
    .select({
      shopId: shops.id,
      ownerId: shops.ownerId,
      status: shops.status,
      appliedAt: sql<string>`${shops.appliedAt}::text`,
      // 하위 질의는 쿼리 빌더로 만든다. 고르는 칸의 sql 글자 안에서는 열 이름에 표 이름이 붙지 않아서,
      // shop_reviews 안에서 shops.id를 가리키지 못한다(join이 없는 조회일 때)
      reviewed: exists(
        db
          .select({ one: sql`1` })
          .from(shopReviews)
          .where(and(eq(shopReviews.shopId, shops.id), eq(shopReviews.appliedAt, shops.appliedAt))),
      ).mapWith(Boolean),
      businessDocPath: shops.businessDocPath,
      businessRegistrationNumber: shops.businessRegistrationNumber,
      businessName: shops.businessName,
      representativeName: shops.representativeName,
      openedOn: shops.openedOn,
      roadAddress: shops.roadAddress,
      jibunAddress: shops.jibunAddress,
      category: shops.category,
      ntsCheck: shops.ntsCheck,
      sido: shops.sido,
      sigungu: shops.sigungu,
      sigunguCode: shops.sigunguCode,
    })
    .from(shops)
    .where(eq(shops.id, shopId));
  if (!shop) return null;

  // 같은 사업자등록번호의 다른 샵(상태와 상관없이). 번호가 비었으면 찾지 않는다
  const digits = shop.businessRegistrationNumber.replace(/\D/g, '');
  const sameBusiness = digits
    ? and(ne(shops.id, shopId), sql`${digitsOf(shops.businessRegistrationNumber)} = ${digits}`)
    : sql`false`;
  const [same] = await db.select({ n: count() }).from(shops).where(sameBusiness);
  const [ownerFault] = await db
    .select({ n: count() })
    .from(reservations)
    .innerJoin(slots, eq(slots.id, reservations.slotId))
    .where(
      and(
        eq(reservations.cancelActor, 'owner_fault'),
        inArray(slots.shopId, db.select({ id: shops.id }).from(shops).where(sameBusiness)),
      ),
    );
  const [rejected] = await db
    .select({ n: count() })
    .from(adminActions)
    .where(
      and(
        eq(adminActions.targetType, 'shop'),
        eq(adminActions.targetId, shopId),
        eq(adminActions.action, 'shop.reject'),
      ),
    );

  return {
    shopId: shop.shopId,
    ownerId: shop.ownerId,
    status: shop.status,
    appliedAt: shop.appliedAt,
    reviewed: shop.reviewed,
    businessDocPath: shop.businessDocPath,
    applied: {
      businessRegistrationNumber: shop.businessRegistrationNumber,
      businessName: shop.businessName,
      representativeName: shop.representativeName,
      openedOn: shop.openedOn,
      roadAddress: shop.roadAddress,
      jibunAddress: shop.jibunAddress,
      // DB 제약(shops_category_check)으로 업종 목록의 값만 들어간다
      category: shop.category as ShopCategory,
    },
    ntsCheck: shop.ntsCheck,
    sigunguCode: shop.sigunguCode,
    region: `${shop.sido} ${shop.sigungu}`,
    sameBusinessShopCount: same?.n ?? 0,
    ownerFaultCount: ownerFault?.n ?? 0,
    rejectedCount: rejected?.n ?? 0,
  };
}

/** 등록증과 견주는 신청 값(AppliedBusinessInfo)의 열 */
const APPLIED_COLUMNS = {
  businessRegistrationNumber: shops.businessRegistrationNumber,
  businessName: shops.businessName,
  representativeName: shops.representativeName,
  openedOn: shops.openedOn,
  roadAddress: shops.roadAddress,
  jibunAddress: shops.jibunAddress,
  category: shops.category,
};

/** 지금 샵의 값이 심사가 본 값과 모두 같은지 */
const sameAsChecked = (
  current: {
    applied: Record<keyof AppliedBusinessInfo, string | null>;
    businessDocPath: string | null;
  },
  checked: ShopReviewToSave['checked'],
) =>
  current.businessDocPath === checked.businessDocPath &&
  (Object.keys(APPLIED_COLUMNS) as (keyof AppliedBusinessInfo)[]).every(
    (field) => current.applied[field] === checked.applied[field],
  );

export type ShopReviewToSave = {
  shopId: string;
  /** readShopForAiReview가 준 신청 시각(DB 글자) */
  appliedAt: string;
  /** AI가 읽은 값과 모델. AI가 실패했거나 부르지 않았으면 둘 다 null */
  readValues: ShopReviewReadValues | null;
  model: string | null;
  issues: ShopReviewIssue[];
  /** 이 심사가 본 신청 값과, 심사가 끝난 뒤 샵에 있어야 하는 등록증 경로. 지금 값과 다르면 그사이 원장님이 고친 것이다 */
  checked: { applied: AppliedBusinessInfo; businessDocPath: string | null };
  /** 자동 승인 설정(SHOP_REVIEW_AUTO_APPROVE). 꺼져 있으면 걸린 이유가 없어도 운영자 확인 필요로 남긴다 */
  autoApprove: boolean;
};

/**
 * 심사 결과를 남긴다. 트랜잭션 안에서 부른다.
 * 샵 줄을 잠근 뒤 아직 승인 대기이고 같은 신청인지 보고(decideShopReview), 걸린 이유가 없으면 같은 트랜잭션에서 자동 승인한다.
 * 승인 대기 중에 사업자 정보를 고치면 신청 시각은 그대로라서, AI가 본 값이 지금 값과 같은지도 본다(다르면 changed_while_reading, AIREVIEW-14).
 * 같은 신청을 이미 심사했거나 샵이 없으면 아무것도 바꾸지 않고 null
 */
export async function saveShopReview(
  tx: Db,
  input: ShopReviewToSave,
): Promise<{ result: ShopReviewResult } | null> {
  const [shop] = await tx
    .select({
      current: sql<boolean>`${shops.status} = 'pending' and ${shops.appliedAt} = ${input.appliedAt}::timestamptz`,
      businessDocPath: shops.businessDocPath,
      applied: APPLIED_COLUMNS,
    })
    .from(shops)
    .where(eq(shops.id, input.shopId))
    .for('update');
  if (!shop) return null;

  // AI가 읽는 사이 원장님이 다른 등록증을 저장했고 그것이 아직 가리기 전이면, 모두 맞았어도 자동 승인하지 않는다(#907)
  const issues =
    input.issues.length === 0 && (await isShopDocWaiting(tx, input.shopId))
      ? [{ code: 'resident_number_waiting' }]
      : [...input.issues];
  // 처리됐거나 다시 신청한 것이면 그 이유(reviewed_before_ai)만 남긴다
  if (shop.current && !sameAsChecked(shop, input.checked)) {
    issues.push({ code: 'changed_while_reading' });
  }
  const decision = decideShopReview(issues, shop.current, input.autoApprove);
  const [saved] = await tx
    .insert(shopReviews)
    .values({
      shopId: input.shopId,
      appliedAt: sql`${input.appliedAt}::timestamptz`,
      result: decision.result,
      readValues: input.readValues,
      issues: decision.issues,
      model: input.model,
      checkedAt: sql`now()`,
    })
    .onConflictDoNothing({ target: [shopReviews.shopId, shopReviews.appliedAt] })
    .returning({ id: shopReviews.id });
  if (!saved) return null;

  // 위에서 잠그고 승인 대기임을 봤으니 바뀌어야 한다. 아니면 심사 줄까지 되돌린다
  if (decision.result === 'auto_approved' && !(await autoApproveShop(tx, input.shopId))) {
    throw new Error('자동 승인하지 못했어요');
  }
  return { result: decision.result };
}
