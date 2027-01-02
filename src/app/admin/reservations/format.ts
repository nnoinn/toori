// 매물·예약 조회 화면 표시 모양 (A-103, W18).

import type { VariantProps } from 'class-variance-authority';

import type { badgeVariants } from '@/components/ui/badge';
import type { ReservationStatus, VisitResult } from '@/db/schema/payments';
import type { RefundReason } from '@/db/schema/refunds';
import type { ExtraOption } from '@/db/schema/shops';
import { type SlotCloseReason, SLOT_STATUSES, type SlotStatus } from '@/db/schema/slots';
import {
  getSlotStatus,
  isSlotOnHold,
  type SlotHoldInput,
  type SlotStatusInput,
} from '@/features/slot-status/slot-status';
import type { WindowState } from '@/server/slot-windows/types';

import { toDateRange, toRegionCode } from '../list-filter';
import { type SortRule, sortValue, toListSort } from '../list-sort';
import { toPageNumber, toSearchQuery } from '../lookup';

/** 목록 탭. 주소 ?tab= 값. windows는 시간대 매물(#567) */
export const LOOKUP_TABS = ['reservations', 'slots', 'windows'] as const;
export type LookupTab = (typeof LOOKUP_TABS)[number];

export function toLookupTab(value: string | undefined): LookupTab {
  return LOOKUP_TABS.find((tab) => tab === value) ?? 'reservations';
}

/** 예약 목록 거르기. 주소 ?status= 값. review는 운영자가 확인해야 하는 예약이다 */
export const RESERVATION_FILTERS = [
  'all',
  'confirmed',
  'completed',
  'no_show',
  'cancelled',
  'review',
] as const;
export type ReservationFilter = (typeof RESERVATION_FILTERS)[number];

export function toReservationFilter(value: string | undefined): ReservationFilter {
  return RESERVATION_FILTERS.find((filter) => filter === value) ?? 'all';
}

export const RESERVATION_FILTER_LABELS: Record<ReservationFilter, string> = {
  all: '전체',
  confirmed: '예정',
  completed: '이용 완료',
  no_show: '노쇼',
  cancelled: '취소',
  review: '확인 필요',
};

/** 예약 목록에서 눌러서 정렬하는 표 제목(#1075). 첫 칸이 예약한 시각이라 처음에는 최근에 예약한 것부터다 */
export const RESERVATION_SORT = {
  columns: { booked: 'desc', shop: 'asc', customer: 'asc', start: 'desc', amount: 'desc' },
  initial: { column: 'booked', direction: 'desc' },
} satisfies SortRule<'booked' | 'shop' | 'customer' | 'start' | 'amount'>;
export type ReservationSortColumn = keyof typeof RESERVATION_SORT.columns;

/** 매물 목록에서 눌러서 정렬하는 표 제목. 처음에는 시작이 늦은 것부터다 */
export const SLOT_SORT = {
  columns: { shop: 'asc', start: 'desc', list: 'desc', discount: 'desc', sale: 'desc' },
  initial: { column: 'start', direction: 'desc' },
} satisfies SortRule<'shop' | 'start' | 'list' | 'discount' | 'sale'>;
export type SlotSortColumn = keyof typeof SLOT_SORT.columns;

/** 시간대 매물 목록에서 눌러서 정렬하는 표 제목. 예약된 칸과 상태는 한 쪽을 읽은 뒤에 계산해서 정렬할 수 없다 */
export const WINDOW_SORT = {
  columns: { shop: 'asc', start: 'desc' },
  initial: { column: 'start', direction: 'desc' },
} satisfies SortRule<'shop' | 'start'>;
export type WindowSortColumn = keyof typeof WINDOW_SORT.columns;

const LOOKUP_SORTS: Record<LookupTab, SortRule> = {
  reservations: RESERVATION_SORT,
  slots: SLOT_SORT,
  windows: WINDOW_SORT,
};

/** 예약 목록의 기간 기준. 주소 ?by= 값. booked는 예약한 날, service는 서비스 받는 날. 매물과 시간대 매물은 늘 서비스 날이다 */
export const PERIOD_BASES = ['booked', 'service'] as const;
export type PeriodBasis = (typeof PERIOD_BASES)[number];

export const PERIOD_BASIS_LABELS: Record<PeriodBasis, string> = {
  booked: '예약한 날',
  service: '서비스 날',
};

/** 매물 목록 거르기. 주소 ?status= 값 */
export type SlotFilter = 'all' | SlotStatus;
export const SLOT_FILTERS: readonly SlotFilter[] = ['all', ...SLOT_STATUSES];

export function toSlotFilter(value: string | undefined): SlotFilter {
  return SLOT_FILTERS.find((filter) => filter === value) ?? 'all';
}

/**
 * 시간대 매물 목록 거르기(#567). 주소 ?status= 값. 지금 시각으로 나눈다:
 * 게시예정(게시 시각 전), 게시중(게시 시각이 지났고 끝나지 않음, 다 찬 시간대 포함), 마감(마감했거나 끝남)
 */
export const WINDOW_FILTERS = ['all', 'scheduled', 'published', 'closed'] as const;
export type WindowFilter = (typeof WINDOW_FILTERS)[number];

export function toWindowFilter(value: string | undefined): WindowFilter {
  return WINDOW_FILTERS.find((filter) => filter === value) ?? 'all';
}

export const WINDOW_FILTER_LABELS: Record<WindowFilter, string> = {
  all: '전체',
  scheduled: '게시예정',
  published: '게시중',
  closed: '마감',
};

/** 시간대 매물 한 줄의 상태 이름. 다 참은 게시중인데 남은 시간에 들어가는 서비스가 없는 것(windowStatus) */
export const WINDOW_STATE_LABELS: Record<WindowState, string> = {
  scheduled: '게시예정',
  published: '게시중',
  full: '다 참',
  closed: '마감',
};

/** 상태 배지 색(공통 UI Badge의 variant) */
export type StatusBadgeVariant = NonNullable<VariantProps<typeof badgeVariants>['variant']>;

// 상태 배지 색(#587, 11/24 nnoinn 손 점검). [예약]·[매물]·[시간대 매물] 목록과 각 상세, 샵 상세 '매물 관리'가 같이 쓴다.
// 같은 뜻이면 같은 색(원장님 화면 status-style.ts와 같은 원칙): 예약의 "예정" = 매물의 "예약됨" = 시간대의 "다 참"은 진한 초록,
// 판매 중(게시중)은 연한 초록 바탕에 초록 글자(진한 초록과 한눈에 구분되게), 판매 전(게시예정)은 테두리만, 끝난 것(이용 완료·마감·완료)은 회색, 취소·무효는 흐린 회색 테두리,
// 노쇼는 빨강, 확인이 필요하거나 결제 중이면 주황. 색은 사진을 보고 nnoinn이 바꿀 수 있다

/** 매물 상태 배지 색(getSlotStatus 결과) */
export const SLOT_STATUS_BADGES: Record<SlotStatus, StatusBadgeVariant> = {
  scheduled: 'outline',
  published: 'soft',
  reserved: 'default',
  closed: 'muted',
  completed: 'muted',
  cancelled: 'faded',
};

/** 시간대 매물 상태 배지 색(windowStatus 결과) */
export const WINDOW_STATE_BADGES: Record<WindowState, StatusBadgeVariant> = {
  scheduled: 'outline',
  published: 'soft',
  full: 'default',
  closed: 'muted',
};

/** 손님이 결제 중(10분 홀딩)인 매물에 같이 붙이는 "결제 중" 배지 색 */
export const HOLDING_BADGE: StatusBadgeVariant = 'warning';
/** 환불 금액 확인이 필요한 예약에 같이 붙이는 "확인 필요" 배지 색 */
export const REVIEW_BADGE: StatusBadgeVariant = 'warning';
/** 무효가 된 예약(A-108)에 같이 붙이는 "무효" 배지 색 */
export const VOID_BADGE: StatusBadgeVariant = 'faded';

/** 예약 상태 배지 색. 이름(labelReservation)과 같은 기준: 취소가 먼저이고, 노쇼는 방문 결과로 본다 */
export function reservationBadge(
  status: ReservationStatus,
  visitResult: VisitResult | null,
): StatusBadgeVariant {
  if (status === 'cancelled') return 'faded';
  if (visitResult === 'no_show') return 'destructive';
  if (status === 'completed') return 'muted';
  return 'default';
}

/** 운영자가 강제 마감할 수 있는 시간대 매물(#373 ④): 마감하지 않았고 끝나지 않음. 막는 것은 서버가 다시 본다 */
export function canForceCloseWindow(state: WindowState): boolean {
  return state !== 'closed';
}

/** 세 목록이 같이 쓰는 주소 값 */
export type LookupParams = {
  tab: LookupTab;
  /** 상태 거르기. 탭마다 있는 값이 다르다 */
  status: string;
  query: string;
  /** 정렬(주소 값, 예: amount_desc) */
  sort: string;
  by: PeriodBasis;
  from: string | null;
  to: string | null;
  /** 시·군·구 코드 */
  region: string | null;
  /** 주소에 적힌 쪽. 실제로 보여 준 쪽은 조회 결과에서 받는다 */
  page: number;
};

const toLookupStatus = {
  reservations: toReservationFilter,
  slots: toSlotFilter,
  windows: toWindowFilter,
} satisfies Record<LookupTab, (value: string | undefined) => string>;

/** 주소 값 읽기. 모르는 탭·상태·정렬은 기본값이고, 모양이 틀린 날짜와 지역은 거르지 않으며, 틀린 쪽은 1쪽이다 */
export function toLookupParams(
  raw: Partial<
    Record<
      'tab' | 'status' | 'q' | 'sort' | 'by' | 'from' | 'to' | 'region' | 'page',
      string | undefined
    >
  >,
): LookupParams {
  const tab = toLookupTab(raw.tab);
  return {
    tab,
    status: toLookupStatus[tab](raw.status),
    query: toSearchQuery(raw.q),
    sort: sortValue(toListSort(raw.sort, LOOKUP_SORTS[tab])),
    by: tab === 'reservations' && raw.by === 'service' ? 'service' : 'booked',
    ...toDateRange(raw.from, raw.to),
    region: toRegionCode(raw.region),
    page: toPageNumber(raw.page),
  };
}

/** 거르기 줄에서 고른 조건(기간·지역)이 있는지. 상태와 검색어는 따로 보여서 세지 않는다 */
export function hasLookupFilter(params: LookupParams): boolean {
  return Boolean(params.from || params.to || params.region) || params.by !== 'booked';
}

/** 거르기 줄의 조건만 지운 주소. 탭·상태·검색어·정렬은 그대로 두고 1쪽부터 본다 */
export function clearedLookupHref({ tab, status, query, sort }: LookupParams): string {
  return lookupHref({ tab, status, query, sort });
}

/** 검색하거나 거르기를 바꿔도 그대로 보낼 값(탭·상태·정렬). 기본값은 넣지 않는다 */
export function keptLookupValues({ tab, status, sort }: LookupParams): Record<string, string> {
  const [, search] = lookupHref({ tab, status, sort }).split('?');
  return Object.fromEntries(new URLSearchParams(search));
}

/** 목록 주소. 기본값은 주소에 넣지 않는다(쪽을 안 주면 1쪽) */
export function lookupHref(input: Partial<LookupParams> & { tab: LookupTab }): string {
  const params = new URLSearchParams();
  if (input.tab !== 'reservations') params.set('tab', input.tab);
  if (input.status && input.status !== 'all') params.set('status', input.status);
  if (input.query) params.set('q', input.query);
  if (input.sort && input.sort !== sortValue(LOOKUP_SORTS[input.tab].initial)) {
    params.set('sort', input.sort);
  }
  if (input.by && input.by !== 'booked') params.set('by', input.by);
  for (const key of ['from', 'to', 'region'] as const) {
    const value = input[key];
    if (value) params.set(key, value);
  }
  if (input.page && input.page > 1) params.set('page', String(input.page));
  const search = params.toString();
  return search ? `/admin/reservations?${search}` : '/admin/reservations';
}

const ORDER_STATUS_LABELS: Record<string, string> = {
  pending: '결제 대기',
  paid: '결제 확인(자동 취소 전)',
  confirmed: '확정',
  failed: '실패',
  auto_cancelled: '자동 취소',
};

export function labelOrderStatus(status: string): string {
  return ORDER_STATUS_LABELS[status] ?? status;
}

const CANCEL_ACTOR_LABELS: Record<string, string> = {
  customer: '고객',
  owner_fault: '원장님 귀책',
  system: '자동',
  admin: '운영자',
  agreed: '합의 후 취소',
};

export function labelCancelActor(actor: string | null): string {
  if (!actor) return '-';
  return CANCEL_ACTOR_LABELS[actor] ?? actor;
}

// 모든 환불 사유를 적어야 타입 검사를 통과한다(사유가 늘면 여기서 걸린다). 예약 무효·하지 않은 옵션이 빠져 영어 값이 보였다(12/10)
const REFUND_REASON_LABELS: Record<RefundReason, string> = {
  customer_cancel: '고객 취소',
  owner_fault: '원장님 귀책',
  auto_cancel: '자동 취소',
  admin_exception: '운영자 예외',
  agreed_cancel: '합의 후 취소',
  void: '예약 무효',
  option_skipped: '하지 않은 옵션',
};

export function labelRefundReason(reason: string): string {
  return REFUND_REASON_LABELS[reason as RefundReason] ?? reason;
}

/** 손님이 고른 추가 요금 옵션 한 줄(S-111 ②). skipped는 방문 처리 때 하지 않았다고 뺀 옵션 */
export type OptionLine = { id: string; name: string; amount: number; skipped: boolean };

/** 주문에 복사된 옵션 줄(고른 순서 그대로)에 뺀 옵션 표시를 붙인다 */
export function optionLines(
  options: readonly ExtraOption[],
  skippedOptionIds: readonly string[],
): OptionLine[] {
  const skipped = new Set(skippedOptionIds);
  return options.map((option) => ({
    id: option.id,
    name: option.name,
    amount: option.amount,
    skipped: skipped.has(option.id),
  }));
}

export function labelRefundStatus(status: string): string {
  return status === 'requested' ? '진행 중' : '끝남';
}

const REFUND_BAND_LABELS: Record<string, string> = {
  over_24h: '24시간 이상',
  '6h_to_24h': '6~24시간',
  under_6h: '6시간 미만',
};

export function labelRefundBand(band: string | null): string {
  if (!band) return '-';
  return REFUND_BAND_LABELS[band] ?? band;
}

/** 취소할 때 시작까지 남은 시간. 예: "30.5시간 전" */
export function labelHoursBefore(hours: number | null): string {
  if (hours === null) return '-';
  if (hours < 0) return `시작 ${(-hours).toFixed(1)}시간 뒤`;
  return `${hours.toFixed(1)}시간 전`;
}

/** 샵의 취소 기록 한 줄에 붙이는 말. 예: "시작 30.5시간 전 취소". 시작한 뒤 원장님 사정 취소로 바꿨으면(A-104) "시작한 뒤 취소" */
export function cancelTimingText(hoursBeforeStart: number): string {
  return hoursBeforeStart < 0
    ? '시작한 뒤 취소'
    : `시작 ${labelHoursBefore(hoursBeforeStart)} 취소`;
}

/** 매물 상세 주소(11/19 운영자 화면 피드백). 매물·예약 메뉴 아래에 둬서 왼쪽 메뉴가 그대로 켜진다 */
export function slotDetailHref(slotId: string): string {
  return `/admin/reservations/slots/${slotId}`;
}

/** 시간대 매물 상세 주소(#567 2번) */
export function windowDetailHref(windowId: string): string {
  return `/admin/reservations/windows/${windowId}`;
}

const SLOT_CLOSE_REASON_LABELS: Record<SlotCloseReason, string> = {
  other_channel: '다른 곳 예약',
  mistake: '잘못 올림',
  other: '기타',
  hold_released: '결제 없이 홀딩 끝남',
  admin: '운영자 마감',
  account_withdrawal: '계정 탈퇴로 일괄 마감',
  same_time_booked: '같은 시간 예약',
  designer_hidden: '디자이너 숨김',
};

/** 매물 마감 사유. 앞의 셋은 원장님이 고른 것이다(S-206) */
export function labelSlotCloseReason(reason: string | null): string {
  if (!reason) return '-';
  return SLOT_CLOSE_REASON_LABELS[reason as SlotCloseReason] ?? reason;
}

/** 매물을 올린 방식 */
export type SlotOrigin = 'single' | 'window' | 'relist';

export const SLOT_ORIGIN_LABELS: Record<SlotOrigin, string> = {
  single: '한 시술 매물',
  window: '시간대 매물에서 손님이 고른 칸',
  relist: '취소된 매물을 재등록',
};

/** 시간대 안에서 손님이 만든 칸이면 window, 취소된 매물을 다시 올린 것이면 relist, 아니면 single */
export function slotOrigin(slot: {
  windowId: string | null;
  relistedFromSlotId: string | null;
}): SlotOrigin {
  if (slot.windowId) return 'window';
  return slot.relistedFromSlotId ? 'relist' : 'single';
}

/**
 * 운영자가 강제 마감할 수 있는 매물(#373 ④): 지금 판매 전(게시예정·게시중)이고 손님이 결제 중이 아니며,
 * 시간대 안에서 손님이 만든 칸이 아님(그때는 그 시간대를 마감한다). 버튼을 보일지만 정하고, 막는 것은 서버가 다시 본다
 */
export function canForceCloseSlot(
  slot: SlotStatusInput & SlotHoldInput & { windowId: string | null },
  now: Date,
): boolean {
  const status = getSlotStatus(slot, now);
  return (
    (status === 'scheduled' || status === 'published') &&
    !isSlotOnHold(slot, now) &&
    slot.windowId === null
  );
}
