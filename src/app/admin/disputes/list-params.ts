// 운영자 이의제기 목록(A-104)의 탭·거르기·정렬과 주소(#1075).
// 이름표(format.ts)는 브라우저 코드도 가져가서, 지역 자료를 읽는 이 파일과 나눠 둔다

import type { DisputeType } from '@/db/schema';

import { toDateRange, toRegionCode } from '../list-filter';
import { pageValue, toListHref, valuesInHref } from '../list-href';
import { type ListSort, type SortRule, sortValue, toListSort } from '../list-sort';
import { toPageNumber, toSearchQuery } from '../lookup';
import { DISPUTE_TYPE_LABELS } from './format';

export const DISPUTES_PATH = '/admin/disputes';

/** 목록 탭: 확인 중(기본, 정산 보류 중) / 결론 / 전체 */
export const DISPUTE_FILTERS = ['open', 'resolved', 'all'] as const;
export type DisputeFilter = (typeof DISPUTE_FILTERS)[number];

export const DISPUTE_FILTER_LABELS: Record<DisputeFilter, string> = {
  open: '확인 중',
  resolved: '결론',
  all: '전체',
};

/** 눌러서 정렬하는 표 제목. 결론 시각(handled)은 결론 탭에만 있다 */
export type DisputeSortColumn = 'received' | 'shop' | 'handled';

/**
 * 탭마다 처음 순서. 확인 중은 오래 기다린 것부터(정산 보류가 길어지지 않게), 결론은 최근에 결론 낸 것부터,
 * 전체는 최근에 받은 것부터
 */
export function disputeSortRule(filter: DisputeFilter): SortRule<DisputeSortColumn> {
  const received = filter === 'open' ? 'asc' : 'desc';
  return {
    columns: { received, shop: 'asc', handled: 'desc' },
    initial:
      filter === 'resolved'
        ? { column: 'handled', direction: 'desc' }
        : { column: 'received', direction: received },
  };
}

/** 주소의 정렬 값. 없거나 모르는 값, 그 탭에 없는 열이면 그 탭의 처음 정렬 */
export function toDisputeSort(
  value: string | undefined,
  filter: DisputeFilter,
): ListSort<DisputeSortColumn> {
  const rule = disputeSortRule(filter);
  const sort = toListSort(value, rule);
  return sort.column === 'handled' && filter !== 'resolved' ? rule.initial : sort;
}

/** 이의제기 목록의 주소 값 */
export type DisputeListParams = {
  filter: DisputeFilter;
  /** 정렬(주소 값, 예: received_desc) */
  sort: string;
  query: string;
  /** 받은 날 */
  from: string | null;
  to: string | null;
  type: DisputeType | null;
  /** 샵이 있는 시·군·구 코드 */
  region: string | null;
  page: number;
};

/** 주소 값 읽기. 모르는 탭과 정렬은 기본값이고, 모르는 종류·지역과 틀린 날짜는 거르지 않으며, 틀린 쪽은 1쪽이다 */
export function toDisputeParams(
  raw: Partial<Record<string, string | undefined>>,
): DisputeListParams {
  const filter = DISPUTE_FILTERS.find((value) => value === raw.status) ?? 'open';
  return {
    filter,
    sort: sortValue(toDisputeSort(raw.sort, filter)),
    query: toSearchQuery(raw.q),
    ...toDateRange(raw.from, raw.to),
    type: Object.hasOwn(DISPUTE_TYPE_LABELS, raw.type ?? '') ? (raw.type as DisputeType) : null,
    region: toRegionCode(raw.region),
    page: toPageNumber(raw.page),
  };
}

/** 목록 주소. 기본값(확인 중, 그 탭의 처음 정렬, 1쪽)과 빈 값은 주소에 넣지 않는다 */
export function disputesHref(input: Partial<DisputeListParams> = {}): string {
  const filter = input.filter ?? 'open';
  const sort = sortValue(toDisputeSort(input.sort, filter));
  return toListHref(DISPUTES_PATH, {
    status: filter === 'open' ? null : filter,
    q: input.query,
    sort: sort === sortValue(disputeSortRule(filter).initial) ? null : sort,
    from: input.from,
    to: input.to,
    type: input.type,
    region: input.region,
    page: pageValue(input.page),
  });
}

/** 다른 탭의 주소. 검색어와 거르기는 남고, 정렬을 고르지 않았으면 그 탭의 처음 정렬로 본다 */
export function disputeTabHref(params: DisputeListParams, filter: DisputeFilter): string {
  const chosen = params.sort !== sortValue(disputeSortRule(params.filter).initial);
  return disputesHref({ ...params, filter, sort: chosen ? params.sort : undefined, page: 1 });
}

/** 거르기 줄에서 고른 조건이 있는지. 탭과 검색어는 따로 보여서 세지 않는다 */
export function hasDisputeFilter({ from, to, type, region }: DisputeListParams): boolean {
  return Boolean(from || to || type || region);
}

/** 거르기 줄의 조건만 지운 주소. 탭·검색어·정렬은 그대로 둔다 */
export function clearedDisputesHref({ filter, sort, query }: DisputeListParams): string {
  return disputesHref({ filter, sort, query });
}

/** 검색하거나 거르기를 바꿔도 그대로 보낼 값(탭·정렬). 기본값은 넣지 않는다 */
export function keptDisputeValues({ filter, sort }: DisputeListParams): Record<string, string> {
  return valuesInHref(disputesHref({ filter, sort }));
}
