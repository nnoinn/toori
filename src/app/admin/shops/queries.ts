// 입점 심사 조회 (A-101, 연결 #13 #50). 운영자 화면에서만 쓰는 서버 코드라 화면 폴더에 둔다.
// 화면(page)이 ensureAdminPage()로 관리자를 확인한 뒤 부른다. db를 받아서 테스트(withRollback)에서도 같은 조회를 쓴다.
// 정산 계좌는 은행·뒷자리 4개·예금주만 읽는다(계좌번호 암호문은 읽지 않는다, 10/29 결정).

import 'server-only';

import {
  and,
  asc,
  count,
  desc,
  eq,
  inArray,
  isNotNull,
  or,
  sql,
  type SQLWrapper,
} from 'drizzle-orm';

import type { getDb } from '@/db';
import {
  adminActions,
  owners,
  payoutAccounts,
  shopMembers,
  shopReviews,
  shops,
  type ShopStatus,
} from '@/db/schema';
import type { ShopReviewResult } from '@/db/schema/shops';
import type { ShopCategory } from '@/server/policy';
import { categoryBeforeReview } from '@/server/shops/category-review';

import { isInRegion, isWithin, sortedBy } from '../filter-condition';
import type { ListFilters } from '../list-filter';
import type { ListSort } from '../list-sort';
import { ADMIN_PAGE_SIZE, type PageResult, toPage } from '../lookup';
import { businessNumberMatches, searchCondition, textMatches } from '../search-condition';
import { type ReviewFilter, type ReviewSortColumn, reviewSortRule } from './list-params';

type DbReader = Pick<ReturnType<typeof getDb>, 'select'>;

export type ShopReviewRow = {
  shopId: string;
  name: string;
  category: string;
  businessName: string;
  sigungu: string;
  status: ShopStatus;
  appliedAt: Date;
  reviewedAt: Date | null;
  /** 지금 신청의 AI 입점 심사 결과(A-115). 심사 줄이 없으면 null(AI 확인 안 됨) */
  aiResult: ShopReviewResult | null;
  /** 승인된 뒤 업종을 바꿔서 다시 심사받는 샵이면 바꾸기 전 업종, 처음 신청이면 null(AIREVIEW-13) */
  categoryBefore: ShopCategory | null;
};

const SORT_BY = {
  applied: shops.appliedAt,
  shop: shops.name,
  reviewed: shops.reviewedAt,
} satisfies Record<ReviewSortColumn, SQLWrapper>;

/** 지금 신청(신청 시각이 같은 줄)의 심사만 붙인다. 다시 신청하면 지난 심사는 붙지 않는다. 신청마다 심사는 한 줄이다(DB unique) */
const currentReview = and(
  eq(shopReviews.shopId, shops.id),
  eq(shopReviews.appliedAt, shops.appliedAt),
);

/**
 * 입점 심사 목록 한 쪽(20곳, #1010). 검색어는 샵 이름·상호·대표자 일부나 사업자등록번호 전체(#1075),
 * 기간은 신청한 날(한국 날짜), 업종은 지금 업종, 지역은 샵의 시·군·구
 */
export async function selectShopsForReview(
  db: DbReader,
  input: ListFilters & {
    filter: ReviewFilter;
    query?: string;
    category?: ShopCategory | null;
    /** 안 주면 그 탭의 처음 정렬 */
    sort?: ListSort<ReviewSortColumn>;
    page?: number;
  },
): Promise<PageResult<ShopReviewRow>> {
  const { filter } = input;
  const { column, direction } = input.sort ?? reviewSortRule(filter).initial;
  const where = and(
    filter === 'all'
      ? undefined
      : filter === 'ai_auto'
        ? eq(shopReviews.result, 'auto_approved')
        : eq(shops.status, filter),
    isWithin(shops.appliedAt, input),
    input.category ? eq(shops.category, input.category) : undefined,
    isInRegion(input.region),
    searchCondition(input.query ?? '', {
      word: (term) => textMatches(term, shops.name, shops.businessName, shops.representativeName),
      number: businessNumberMatches(shops.businessRegistrationNumber),
    }),
  );
  const [{ total }] = await db
    .select({ total: count() })
    .from(shops)
    .leftJoin(shopReviews, currentReview)
    .where(where);
  const { page, pageCount, offset } = toPage(total, input.page ?? 1);
  const rows = await db
    .select({
      shopId: shops.id,
      name: shops.name,
      category: shops.category,
      businessName: shops.businessName,
      sigungu: shops.sigungu,
      status: shops.status,
      appliedAt: shops.appliedAt,
      reviewedAt: shops.reviewedAt,
      aiResult: shopReviews.result,
      categoryBefore: categoryBeforeReview(db),
    })
    .from(shops)
    .leftJoin(shopReviews, currentReview)
    .where(where)
    .orderBy(
      // 아직 심사하지 않은 샵(심사 시각 없음)은 어느 순서로 봐도 뒤에 둔다
      sql`${sortedBy(SORT_BY[column], direction)} nulls last`,
      // 값이 같으면 최근에 신청한 것부터 보고, 끝까지 같으면 샵 id로 정해서 쪽을 넘길 때 겹치거나 빠지지 않는다
      desc(shops.appliedAt),
      asc(shops.id),
    )
    .limit(ADMIN_PAGE_SIZE)
    .offset(offset);
  return {
    // DB의 check 제약이 3가지 상태만 허용한다
    rows: rows.map((row) => ({ ...row, status: row.status as ShopStatus })),
    total,
    page,
    pageCount,
  };
}

/** 승인 대기 샵 수와 그 가운데 업종을 바꿔서 다시 심사받는 샵 수(운영자 첫 화면) */
export async function countPendingShops(
  db: DbReader,
): Promise<{ total: number; categoryChanged: number }> {
  const [row] = await db
    .select({
      total: count(),
      // count는 null(처음 신청)을 세지 않는다
      categoryChanged: sql`count(${categoryBeforeReview(db)})`.mapWith(Number),
    })
    .from(shops)
    .where(eq(shops.status, 'pending'));
  return row ?? { total: 0, categoryChanged: 0 };
}

/** 운영자 첫 화면의 게시 멈춘 샵 카드 */
export type PublishPausedShops = {
  /** 게시를 멈춘 샵 전체 수 */
  total: number;
  /** 오래 멈춘 샵부터 limit곳 */
  shops: { shopId: string; name: string; pausedAt: Date }[];
};

/**
 * 운영자가 새 매물 게시를 멈춘 샵(#373 ④). 따로 모아 보는 화면이 없어서 첫 화면에서 보여 주고, 샵 상세에서 다시 연다.
 * 오래 멈춘 샵부터 limit곳과 전체 수
 */
export async function selectPublishPausedShops(
  db: DbReader,
  limit: number,
): Promise<PublishPausedShops> {
  const paused = isNotNull(shops.publishPausedAt);
  const rows = await db
    .select({ shopId: shops.id, name: shops.name, pausedAt: shops.publishPausedAt })
    .from(shops)
    .where(paused)
    .orderBy(asc(shops.publishPausedAt), asc(shops.id))
    .limit(limit);
  const [totalRow] = await db.select({ n: count() }).from(shops).where(paused);
  return {
    total: totalRow?.n ?? 0,
    // 위 조건으로 멈춘 시각이 있는 샵만 온다
    shops: rows.map((row) => ({ ...row, pausedAt: row.pausedAt as Date })),
  };
}

export type ShopReviewDetail = {
  shopId: string;
  status: ShopStatus;
  appliedAt: Date;
  reviewedAt: Date | null;
  rejectionReason: string | null;
  /** 승인된 뒤 업종을 바꿔서 다시 심사받는 샵이면(반려됐을 때 포함) 바꾸기 전 업종, 아니면 null(AIREVIEW-13) */
  categoryBefore: ShopCategory | null;
  business: {
    businessName: string;
    representativeName: string;
    businessRegistrationNumber: string;
    openedOn: string;
    /** 사업자등록증 경로(비공개 버킷). 운영자가 등록증을 바꾸지 않고 저장할 때 그대로 넘긴다 */
    /** 원장님이 탈퇴하고 30일이 지나 지웠으면 null(#154) */
    businessDocPath: string | null;
    /** 국세청 진위확인 결과와 시각(#208). 비어 있으면 확인 안 함 */
    ntsCheck: string | null;
    ntsCheckedAt: Date | null;
  };
  /** id는 원장님 계정 이력([원장님 이력 보기], #374) 주소에 쓴다 */
  /** phone: 탈퇴하고 30일이 지나 지웠으면 null(#154) */
  owner: { id: string; name: string; phone: string | null };
  shop: {
    name: string;
    category: string;
    phone: string;
    roadAddress: string;
    addressDetail: string | null;
    sido: string;
    sigungu: string;
    /** 원장님이 적은 네이버 플레이스 주소(#966) */
    naverPlaceUrl: string | null;
  };
  /** 은행·뒷자리 4개·예금주만. 가입 때 필수라 보통 있지만 시드 샵에는 없을 수 있다 */
  payout: {
    bankCode: string;
    accountLast4: string;
    accountHolder: string;
    pgSellerStatus: string;
  } | null;
  /** 운영자 작업 기록(승인·반려), 최근 것부터 */
  history: { action: string; memo: string | null; createdAt: Date }[];
};

/** 입점 심사 상세. 없는 샵이면 null */
export async function selectShopForReview(
  db: DbReader,
  shopId: string,
): Promise<ShopReviewDetail | null> {
  const [row] = await db
    .select({
      shopId: shops.id,
      status: shops.status,
      appliedAt: shops.appliedAt,
      reviewedAt: shops.reviewedAt,
      rejectionReason: shops.rejectionReason,
      categoryBefore: categoryBeforeReview(db),
      businessName: shops.businessName,
      representativeName: shops.representativeName,
      businessRegistrationNumber: shops.businessRegistrationNumber,
      openedOn: shops.openedOn,
      businessDocPath: shops.businessDocPath,
      ntsCheck: shops.ntsCheck,
      ntsCheckedAt: shops.ntsCheckedAt,
      ownerId: owners.id,
      ownerName: owners.name,
      ownerPhone: owners.phone,
      name: shops.name,
      category: shops.category,
      phone: shops.phone,
      roadAddress: shops.roadAddress,
      addressDetail: shops.addressDetail,
      sido: shops.sido,
      sigungu: shops.sigungu,
      naverPlaceUrl: shops.naverPlaceUrl,
      bankCode: payoutAccounts.bankCode,
      accountLast4: payoutAccounts.accountLast4,
      accountHolder: payoutAccounts.accountHolder,
      pgSellerStatus: payoutAccounts.pgSellerStatus,
    })
    .from(shops)
    .innerJoin(owners, eq(owners.id, shops.ownerId))
    .leftJoin(payoutAccounts, eq(payoutAccounts.shopId, shops.id))
    .where(eq(shops.id, shopId))
    .limit(1);
  if (!row) return null;

  const history = await db
    .select({
      action: adminActions.action,
      memo: adminActions.memo,
      createdAt: adminActions.createdAt,
    })
    .from(adminActions)
    .where(
      or(
        and(eq(adminActions.targetType, 'shop'), eq(adminActions.targetId, shopId)),
        // 이 샵의 연결을 끊은 기록(S-415). 대상은 연결된 계정이다
        and(
          eq(adminActions.targetType, 'shop_member'),
          inArray(
            adminActions.targetId,
            db
              .select({ id: shopMembers.id })
              .from(shopMembers)
              .where(eq(shopMembers.shopId, shopId)),
          ),
        ),
      ),
    )
    .orderBy(desc(adminActions.createdAt));

  return {
    shopId: row.shopId,
    status: row.status as ShopStatus,
    appliedAt: row.appliedAt,
    reviewedAt: row.reviewedAt,
    rejectionReason: row.rejectionReason,
    categoryBefore: row.categoryBefore,
    business: {
      businessName: row.businessName,
      representativeName: row.representativeName,
      businessRegistrationNumber: row.businessRegistrationNumber,
      openedOn: row.openedOn,
      businessDocPath: row.businessDocPath,
      ntsCheck: row.ntsCheck,
      ntsCheckedAt: row.ntsCheckedAt,
    },
    owner: { id: row.ownerId, name: row.ownerName, phone: row.ownerPhone },
    shop: {
      name: row.name,
      category: row.category,
      phone: row.phone,
      roadAddress: row.roadAddress,
      addressDetail: row.addressDetail,
      sido: row.sido,
      sigungu: row.sigungu,
      naverPlaceUrl: row.naverPlaceUrl,
    },
    payout:
      row.bankCode && row.accountLast4 && row.accountHolder && row.pgSellerStatus
        ? {
            bankCode: row.bankCode,
            accountLast4: row.accountLast4,
            accountHolder: row.accountHolder,
            pgSellerStatus: row.pgSellerStatus,
          }
        : null,
    history,
  };
}
