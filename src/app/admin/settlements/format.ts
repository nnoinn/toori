// 운영자 정산 관리 화면 표시 모양 (A-105, W20 ④). 화면 코드에서만 쓰는 이름 바꾸기·주소 만들기라 이 폴더에 둔다.

import type { SettlementStatus } from '@/db/schema/settlements';
import { formatWon } from '@/lib/format';
import { bookingAmountOf } from '@/server/payments/amount';
import { payoutDateSchema } from '@/server/settlements/settlement-view';
import type { SettlementItemViewKind, SettlementStatementStatus } from '@/server/settlements/types';

import { toDateRange, toRegionCode } from '../list-filter';
import { type SortRule, sortValue, toListSort } from '../list-sort';
import { toPageNumber, toSearchQuery } from '../lookup';

/**
 * 정산서 줄의 예약 금액 칸(S-111 ②). 예약 금액 = 판매가 + 고른 옵션 − 뺀 옵션이고 기준 금액은 이 금액으로 계산한다.
 * 옵션을 고른 줄만 풀이(detail)를 붙이고, 옵션이 없으면 판매가와 같아 풀이는 null이다
 */
export function bookingAmountCell(item: {
  salePrice: number;
  optionsAmount: number;
  skippedOptionsAmount: number;
}): { amount: number; detail: string | null } {
  const amount = bookingAmountOf(item);
  if (item.optionsAmount === 0) return { amount, detail: null };
  const skipped =
    item.skippedOptionsAmount > 0 ? ` − 뺀 옵션 ${formatWon(item.skippedOptionsAmount)}` : '';
  return {
    amount,
    detail: `판매가 ${formatWon(item.salePrice)} + 옵션 ${formatWon(item.optionsAmount)}${skipped}`,
  };
}

/** 목록 탭. 주소 ?status= 값. 기본은 지급 전(지급 요청 전에 확인할 것) */
export const SETTLEMENT_FILTERS = ['pending', 'requested', 'paid', 'failed', 'all'] as const;
export type SettlementFilter = (typeof SETTLEMENT_FILTERS)[number];

export const SETTLEMENT_STATUS_LABELS: Record<SettlementStatus, string> = {
  pending: '지급 전',
  requested: '지급 요청',
  paid: '지급 완료',
  failed: '지급 실패',
};

/** 정산서 상태 이름. 지급 예정(scheduled)은 아직 목요일에 묶이지 않은 장이다 */
export const STATEMENT_STATUS_LABELS: Record<SettlementStatementStatus, string> = {
  scheduled: '지급 예정',
  ...SETTLEMENT_STATUS_LABELS,
};

/** 지급 예정 정산서의 뗄 패널티·실지급액에 붙이는 표시(11/14 nnoinn, 묶기 전에 바뀔 수 있다) */
export const ESTIMATE_MARK = '(예상)';

export const SETTLEMENT_FILTER_LABELS: Record<SettlementFilter, string> = {
  ...SETTLEMENT_STATUS_LABELS,
  all: '전체',
};

/** 거래 종류 이름. 원장님 정산 화면(S-502)과 같은 이름 */
export const SETTLEMENT_KIND_LABELS: Record<SettlementItemViewKind, string> = {
  sale: '이용 완료',
  no_show: '노쇼',
  penalty: '고객 취소',
  agreed_cancel: '합의 후 취소',
  owner_cancel: '원장님 사정 취소',
  void: '무효',
};

/** 0원 정산의 이유 */
export const ZERO_REASON_LABELS = { penalty_offset: '패널티로 상계해서 0원' } as const;

/**
 * 정산 목록에서 눌러서 정렬하는 표 제목(#1075). 처음 순서는 탭마다 다르다: 아직 끝나지 않은 것(지급 전·요청·실패)은
 * 오래된 지급일부터 처리하고, 지급 완료·전체는 최근 지급일부터 본다
 */
export type SettlementSortColumn = 'payout' | 'shop' | 'base' | 'amount';
export function settlementSortRule(filter: SettlementFilter): SortRule<SettlementSortColumn> {
  const payout = filter === 'paid' || filter === 'all' ? 'desc' : 'asc';
  return {
    columns: { payout, shop: 'asc', base: 'desc', amount: 'desc' },
    initial: { column: 'payout', direction: payout },
  };
}

/** 주소의 탭 값. 없거나 모르는 값이면 지급 전 */
export function toSettlementFilter(value: string | undefined): SettlementFilter {
  return SETTLEMENT_FILTERS.find((filter) => filter === value) ?? 'pending';
}

/** 주소의 지급일 값('YYYY-MM-DD'). 모양이 틀리면 null(거르지 않는다) */
export function toPayoutDate(value: string | undefined): string | null {
  const parsed = payoutDateSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** 정산 목록의 주소 값 */
export type SettlementListParams = {
  filter: SettlementFilter;
  /** 정렬(주소 값, 예: amount_desc) */
  sort: string;
  query: string;
  /** 지급일 */
  from: string | null;
  to: string | null;
  /** 샵이 있는 시·군·구 코드 */
  region: string | null;
  /** 정산 목록의 쪽 */
  page: number;
  /** 위 '정산 보류' 칸의 쪽. 정산 목록과 따로 넘긴다(#1010) */
  holdsPage: number;
};

/** 주소 값 읽기. 모르는 탭과 정렬은 기본값이고, 모양이 틀린 날짜와 지역은 거르지 않으며, 틀린 쪽은 1쪽이다 */
export function toSettlementParams(
  raw: Partial<
    Record<
      'status' | 'sort' | 'q' | 'from' | 'to' | 'region' | 'page' | 'holdsPage',
      string | undefined
    >
  >,
): SettlementListParams {
  const filter = toSettlementFilter(raw.status);
  return {
    filter,
    sort: sortValue(toListSort(raw.sort, settlementSortRule(filter))),
    query: toSearchQuery(raw.q),
    ...toDateRange(raw.from, raw.to),
    region: toRegionCode(raw.region),
    page: toPageNumber(raw.page),
    holdsPage: toPageNumber(raw.holdsPage),
  };
}

/** 거르기 줄에서 고른 조건(지급일·지역)이 있는지. 탭과 검색어는 따로 보여서 세지 않는다 */
export function hasSettlementFilter({
  from,
  to,
  region,
}: Pick<SettlementListParams, 'from' | 'to' | 'region'>): boolean {
  return Boolean(from || to || region);
}

/** 거르기 줄의 조건만 지운 주소. 탭·검색어·정렬과 정산 보류의 쪽은 그대로 둔다 */
export function clearedSettlementsHref(params: SettlementListParams): string {
  const { filter, sort, query, holdsPage } = params;
  return settlementsHref({ filter, sort, query, holdsPage });
}

/** 검색하거나 거르기를 바꿔도 그대로 보낼 값(탭·정렬·정산 보류의 쪽). 기본값은 넣지 않는다 */
export function keptSettlementValues(params: SettlementListParams): Record<string, string> {
  const { filter, sort, holdsPage } = params;
  const [, search] = settlementsHref({ filter, sort, holdsPage }).split('?');
  return Object.fromEntries(new URLSearchParams(search));
}

/** 다른 탭의 주소. 정렬을 고르지 않았으면 그 탭의 처음 정렬로 본다 */
export function settlementTabHref(params: SettlementListParams, filter: SettlementFilter): string {
  const chosen = params.sort !== sortValue(settlementSortRule(params.filter).initial);
  return settlementsHref({ ...params, filter, sort: chosen ? params.sort : undefined, page: 1 });
}

/** 화면 안의 자리. 쪽을 넘겨도 넘긴 목록이 보인다 */
export const SETTLEMENT_LIST_ANCHOR = 'settlement-list';
export const SETTLEMENT_HOLDS_ANCHOR = 'settlement-holds';

/** 정산 목록 주소. 기본값(지급 전 탭, 그 탭의 기본 정렬, 빈 검색어·거르기, 1쪽)은 주소에 넣지 않는다 */
export function settlementsHref(
  input: Partial<SettlementListParams> & { filter: SettlementFilter },
): string {
  const params = new URLSearchParams();
  if (input.filter !== 'pending') params.set('status', input.filter);
  if (input.sort && input.sort !== sortValue(settlementSortRule(input.filter).initial)) {
    params.set('sort', input.sort);
  }
  if (input.query) params.set('q', input.query);
  for (const key of ['from', 'to', 'region'] as const) {
    const value = input[key];
    if (value) params.set(key, value);
  }
  if (input.page && input.page > 1) params.set('page', String(input.page));
  if (input.holdsPage && input.holdsPage > 1) params.set('holdsPage', String(input.holdsPage));
  const search = params.toString();
  return search ? `/admin/settlements?${search}` : '/admin/settlements';
}

/** 샵별 정산서 목록 주소 */
export function shopStatementsHref(shopId: string): string {
  return `/admin/settlements/shops/${shopId}`;
}

/**
 * 정산서 한 장 주소. 묶인 정산서는 정산 묶음 id로(운영자 칸까지 보이는 화면),
 * 아직 묶이지 않은 지급 예정 정산서는 샵·지급일로 연다
 */
export function statementHref(input: {
  shopId: string;
  payoutDate: string;
  settlementId?: string | null;
}): string {
  return input.settlementId
    ? `/admin/settlements/${input.settlementId}`
    : `${shopStatementsHref(input.shopId)}/${input.payoutDate}`;
}
