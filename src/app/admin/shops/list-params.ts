// 운영자 입점 승인 목록(A-101)의 탭·거르기·정렬과 주소(#1075).
// 이름표(format.ts)는 다른 화면도 가져가서, 지역 자료를 읽는 이 파일과 나눠 둔다

import { SHOP_CATEGORY_KEYS, type ShopCategory } from '@/server/policy/catalog';
import { SHOP_STATUS_LABELS } from '@/server/shops/status';

import { toDateRange, toRegionCode } from '../list-filter';
import { pageValue, toListHref, valuesInHref } from '../list-href';
import { type ListSort, type SortRule, sortValue, toListSort } from '../list-sort';
import { toPageNumber, toSearchQuery } from '../lookup';

export const SHOPS_PATH = '/admin/shops';

/** 목록 탭. 주소 ?status= 값. ai_auto는 지금 신청을 AI가 자동 승인한 샵(상태와 상관없이, A-115) */
export const REVIEW_FILTERS = ['pending', 'rejected', 'approved', 'ai_auto', 'all'] as const;
export type ReviewFilter = (typeof REVIEW_FILTERS)[number];

export const REVIEW_FILTER_LABELS: Record<ReviewFilter, string> = {
  pending: SHOP_STATUS_LABELS.pending,
  rejected: SHOP_STATUS_LABELS.rejected,
  approved: SHOP_STATUS_LABELS.approved,
  ai_auto: 'AI 자동 승인',
  all: '전체',
};

/** 눌러서 정렬하는 표 제목. 승인 대기 샵은 심사 시각이 늘 비어 있어서, 그 탭에서는 심사 시각으로 정렬하지 않는다 */
export type ReviewSortColumn = 'applied' | 'shop' | 'reviewed';

/**
 * 탭마다 처음 순서(#360 1번). 승인 대기는 먼저 신청한 샵부터 차례로 심사하고, 전체는 최근 신청부터,
 * 반려·승인·AI 자동 승인은 최근에 심사한 것부터 본다
 */
export function reviewSortRule(filter: ReviewFilter): SortRule<ReviewSortColumn> {
  const applied = filter === 'pending' ? 'asc' : 'desc';
  return {
    columns: { applied, shop: 'asc', reviewed: 'desc' },
    initial:
      filter === 'pending' || filter === 'all'
        ? { column: 'applied', direction: applied }
        : { column: 'reviewed', direction: 'desc' },
  };
}

/** 주소의 정렬 값. 없거나 모르는 값, 그 탭에서 정렬하지 않는 열이면 그 탭의 처음 정렬 */
export function toReviewSort(
  value: string | undefined,
  filter: ReviewFilter,
): ListSort<ReviewSortColumn> {
  const rule = reviewSortRule(filter);
  const sort = toListSort(value, rule);
  return sort.column === 'reviewed' && filter === 'pending' ? rule.initial : sort;
}

/** 입점 승인 목록의 주소 값 */
export type ReviewListParams = {
  filter: ReviewFilter;
  /** 정렬(주소 값, 예: applied_desc) */
  sort: string;
  query: string;
  /** 신청한 날 */
  from: string | null;
  to: string | null;
  category: ShopCategory | null;
  /** 샵이 있는 시·군·구 코드 */
  region: string | null;
  page: number;
};

/** 주소 값 읽기. 모르는 탭과 정렬은 기본값이고, 모르는 업종·지역과 틀린 날짜는 거르지 않으며, 틀린 쪽은 1쪽이다 */
export function toReviewParams(raw: Partial<Record<string, string | undefined>>): ReviewListParams {
  const filter = REVIEW_FILTERS.find((value) => value === raw.status) ?? 'pending';
  return {
    filter,
    sort: sortValue(toReviewSort(raw.sort, filter)),
    query: toSearchQuery(raw.q),
    ...toDateRange(raw.from, raw.to),
    category: SHOP_CATEGORY_KEYS.find((key) => key === raw.category) ?? null,
    region: toRegionCode(raw.region),
    page: toPageNumber(raw.page),
  };
}

/** 목록 주소. 기본값(승인 대기, 그 탭의 처음 정렬, 1쪽)과 빈 값은 주소에 넣지 않는다 */
export function shopsHref(input: Partial<ReviewListParams> = {}): string {
  const filter = input.filter ?? 'pending';
  const sort = sortValue(toReviewSort(input.sort, filter));
  return toListHref(SHOPS_PATH, {
    status: filter === 'pending' ? null : filter,
    q: input.query,
    sort: sort === sortValue(reviewSortRule(filter).initial) ? null : sort,
    from: input.from,
    to: input.to,
    category: input.category,
    region: input.region,
    page: pageValue(input.page),
  });
}

/** 다른 탭의 주소. 검색어와 거르기는 남고, 정렬을 고르지 않았으면 그 탭의 처음 정렬로 본다 */
export function shopTabHref(params: ReviewListParams, filter: ReviewFilter): string {
  const chosen = params.sort !== sortValue(reviewSortRule(params.filter).initial);
  return shopsHref({ ...params, filter, sort: chosen ? params.sort : undefined, page: 1 });
}

/** 거르기 줄에서 고른 조건이 있는지. 탭과 검색어는 따로 보여서 세지 않는다 */
export function hasReviewFilter({ from, to, category, region }: ReviewListParams): boolean {
  return Boolean(from || to || category || region);
}

/** 거르기 줄의 조건만 지운 주소. 탭·검색어·정렬은 그대로 둔다 */
export function clearedShopsHref({ filter, sort, query }: ReviewListParams): string {
  return shopsHref({ filter, sort, query });
}

/** 검색하거나 거르기를 바꿔도 그대로 보낼 값(탭·정렬). 기본값은 넣지 않는다 */
export function keptReviewValues({ filter, sort }: ReviewListParams): Record<string, string> {
  return valuesInHref(shopsHref({ filter, sort }));
}
