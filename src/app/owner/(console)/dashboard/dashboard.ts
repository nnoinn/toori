// 원장님 대시보드 매물 나누기 (O9, S-401). 화면('use client')과 서버가 같이 쓴다.
// 상태는 O1의 getSlotStatus로 계산한다(시간이 지나서 바뀌는 상태). "지금"은 서버 시각을 받는다.
// 시간대 매물(#308)도 같은 목록에 섞고, 원장님이 고른 정렬(기본 시작 시각 빠른 순, #358 5번)로 놓는다. 시간대 상태는 서버가 화면을 열 때 windowStatus로 계산해 넘기고,
// 필터·숫자에서는 매물 상태 이름 6개(X-301) 중 하나로 센다(게시예정·게시중·마감).
// 시간대를 마감할 때 손님이 결제 중이라 남긴 칸은 마감 창과 시간대 줄에서 같은 문구(keptSlotsNotice)로 알린다(WINDOW-06).

import type { SlotCloseReason } from '@/db/schema/slots';
import { formatEndTime, formatKstTime, startOfKstDay } from '@/lib/time';
import type { AdminCloseCode } from '@/server/policy';
import {
  getSlotStatus,
  isSlotOnHold,
  SLOT_STATUS_LABELS,
  type SlotStatus,
} from '@/features/slot-status/slot-status';
import type { SlotWindowErrorCode } from '@/server/slot-windows/errors';
import type { KeptWindowSlot, WindowState } from '@/server/slot-windows/types';

import type { ChosenOption } from '../reservations/reservation-detail';
import type { SlotEditProblem } from '../slots/slot-edit';
import type { WindowRatesProblem } from '../slots/window/window-rates';

/** 대시보드 매물 한 줄(화면으로 넘기는 값이라 시각은 ISO 문자열) */
export type DashboardSlot = {
  kind: 'slot';
  id: string;
  /** 저장된 상태. 화면 상태는 viewStatus로 계산한다 */
  status: SlotStatus;
  startAt: string;
  endAt: string;
  publishAt: string;
  /** 등록 시각(등록 최신 순 정렬). 시간대 안에서 손님이 만든 매물이면 손님이 [예약하기]를 누른 시각 */
  createdAt: string;
  menuName: string;
  listPrice: number;
  salePrice: number;
  discountRate: number;
  newCustomerOnly: boolean;
  holdCustomerId: string | null;
  holdExpiresAt: string | null;
  /** 원장님이 직접 마감했으면 사유(S-206) */
  closeReason: SlotCloseReason | null;
  /** 운영자 마감(closeReason admin)이면 운영자가 고른 원장님에게 보여 줄 사유 코드(#489, #499). 그 밖에는 null */
  adminCloseCode: AdminCloseCode | null;
  /** 시간대 매물 안에서 손님이 고른 서비스·시각으로 만든 매물이면 그 시간대(#308). 원장님이 올린 매물이면 null */
  windowId: string | null;
  /** 예약이 있는 매물(예약됨·완료·취소)이면 예약 id. 예약 상세(O11)로 간다 */
  reservationId: string | null;
  /** 예약이 있는 매물이면 예약번호 */
  reservationCode: string | null;
  /** '취소' 매물로 재등록한 새 매물(O13). 없으면 null */
  relistedSlotId: string | null;
};

/**
 * "처리 필요" 줄(#21 Q12). 줄에서 [방문 완료]를 누르면 하지 않은 옵션을 고르게(S-111 ②) 손님이 고른 옵션을 같이 읽는다.
 * 고르지 않았으면 빈 목록
 */
export type NeedsVisitSlot = DashboardSlot & { chosenOptions: ChosenOption[] };

/** 대시보드 시간대 매물 한 줄(#308). 안에서 들어온 예약은 매물 줄(windowId)로 따로 나온다 */
export type DashboardWindow = {
  kind: 'window';
  id: string;
  startAt: string;
  endAt: string;
  publishAt: string;
  /** 등록 시각(등록 최신 순 정렬) */
  createdAt: string;
  /** windowStatus 결과(서버가 화면을 연 시각으로 계산). full은 게시중이지만 남은 시간에 들어가는 서비스가 없음 */
  state: WindowState;
  /** 원장님이 마감했으면 사유 */
  closeReason: SlotCloseReason | null;
  /** 운영자 마감(closeReason admin)이면 운영자가 고른 원장님에게 보여 줄 사유 코드(#489, #499). 그 밖에는 null */
  adminCloseCode: AdminCloseCode | null;
  newCustomerOnly: boolean;
  /** 올린 서비스(메뉴 순서)와 할인율. 정가·메뉴 id는 할인율 수정 창이 쓴다 */
  menus: { menuId: string; name: string; listPrice: number; discountRate: number }[];
  /** 디자이너 계정에게만 true: 다른 디자이너나 정하지 않은 서비스가 같이 들어 있어 수정·마감 대신 부분 마감만 한다(S-415) */
  shared: boolean;
  /** 원장님이 마감했을 때 손님이 결제 중이라 남긴 칸(시작 순). 결제가 끝나거나 칸이 닫히면 빠진다. 없으면 [] */
  keptSlots: KeptSlotSummary[];
};

/** 대시보드 목록의 한 줄: 매물 또는 시간대 */
export type DashboardEntry = DashboardSlot | DashboardWindow;

/** 손님이 결제 중이라 남긴 칸에서 안내에 쓰는 값(마감 결과 closeSlotWindow의 keptSlots와 같은 모양) */
export type KeptSlotSummary = Pick<KeptWindowSlot, 'startAt' | 'endAt' | 'menuName'>;

/**
 * 시간대를 마감할 때 손님이 결제 중이라 남긴 칸 안내(11/13 nnoinn 문구, #308, WINDOW-06). 남긴 칸이 없으면 null.
 * 칸은 받은 순서(시작 순)대로 쉼표로 잇고, 끝 시각은 다음 날이면 "(익일)"을 붙인다(formatEndTime).
 * 예: "손님이 결제 중인 14:00~15:00(커트)은 결제가 끝날 때까지 남아 있어요. 결제하면 예약으로 남고, 결제하지 않으면 자동으로 닫혀요."
 */
export function keptSlotsNotice(kept: readonly KeptSlotSummary[]): string | null {
  if (kept.length === 0) return null;
  const times = kept
    .map(
      (slot) =>
        `${formatKstTime(new Date(slot.startAt))}~${formatEndTime(slot.startAt, slot.endAt)}(${slot.menuName})`,
    )
    .join(', ');
  return `손님이 결제 중인 ${times}은 결제가 끝날 때까지 남아 있어요. 결제하면 예약으로 남고, 결제하지 않으면 자동으로 닫혀요.`;
}

/** 창을 연 사이 매물·시간대가 바뀌어서 막힌 까닭 */
const CHANGED_MEANWHILE: readonly (SlotEditProblem | SlotWindowErrorCode | WindowRatesProblem)[] = [
  'SLOT_NOT_FOUND',
  'SLOT_ON_HOLD',
  'SLOT_RESERVED',
  'SLOT_CLOSED',
  'SLOT_CLOSED_SAME_TIME',
  'SLOT_ENDED',
  'SLOT_CHANGED',
  'WINDOW_NOT_FOUND',
  'WINDOW_CLOSED',
  'MENUS_CHANGED',
];

/**
 * 마감·할인율 수정이 막혔을 때 대시보드를 지금 상태로 새로 읽을지(#1034 94번, SLOT-26). 다른 사람이 먼저 마감했거나 손님이
 * 예약했으면 읽는다. 읽지 않으면 안내를 보고 창을 닫아도 그 줄이 '게시중'으로 남는다. 할인율을 다른 사람이 먼저 바꾼
 * 때(EDITED_BY_OTHER)는 [새로 보기]를 누를 때 읽는다
 */
export function changedMeanwhile(code: string): boolean {
  return (CHANGED_MEANWHILE as readonly string[]).includes(code);
}

/** 예약이 있는 줄에 마우스를 올리면 보이는 안내(11/16 정민석: [상세] 버튼 대신 두 번 누르기) */
export const ROW_DETAIL_HINT = '두 번 누르면 예약 상세';

/** 줄을 두 번 누르거나 Enter를 누르면 여는 예약 상세(O11). 예약이 없는 줄은 null(고르기만 된다) */
export function rowDetailHref(slot: Pick<DashboardSlot, 'reservationId'>): string | null {
  return slot.reservationId ? `/owner/reservations/${slot.reservationId}` : null;
}

/** 대시보드 상태 필터 순서(상태 이름 6개, X-301) */
export const DASHBOARD_STATUSES: readonly SlotStatus[] = [
  'scheduled',
  'published',
  'reserved',
  'closed',
  'cancelled',
  'completed',
];

/**
 * 시간대 상태를 매물 상태 이름으로(필터·숫자·배지). 남은 시간에 들어가는 서비스가 없는 시간대(full)도 아직 열려 있어서
 * 게시중으로 센다(줄에 "고객 목록에서 내려갔어요"를 따로 적는다)
 */
export const WINDOW_VIEW_STATUS: Record<WindowState, SlotStatus> = {
  scheduled: 'scheduled',
  published: 'published',
  full: 'published',
  closed: 'closed',
};

export { SLOT_STATUS_LABELS };

/** 매물을 나누는 날: 오늘(한국 날짜)과 내일 이후(예정) */
export type DashboardDay = 'today' | 'upcoming';

/** 탭: [전체]는 오늘·예정 두 구역을 한 화면에, [오늘]·[예정]은 그날 매물만 다 보여준다(#358) */
export type DashboardTab = 'all' | DashboardDay;

/** [전체] 탭의 구역마다 보여주는 매물 수. 넘으면 구역 아래 [더보기]로 그 탭에 간다(#358, 11/12 nnoinn) */
export const ALL_TAB_SECTION_LIMIT = 7;

/** 상태 필터 값: 상태 하나, 또는 모든 상태('all') */
export type StatusFilter = SlotStatus | 'all';

/** 한국 날짜로 내일 0시 */
export function startOfKstTomorrow(now: Date): Date {
  return new Date(startOfKstDay(now).getTime() + 24 * 60 * 60 * 1000);
}

/**
 * 화면 상태(예: 시작 20분 전이 지난 게시중 매물은 마감). 결제 중(홀딩)이면 홀딩이 끝날 때까지 게시중이다(#931).
 * 시간대는 서버가 계산한 상태를 매물 상태 이름으로 바꾼다
 */
export function viewStatus(entry: DashboardEntry, now: Date): SlotStatus {
  if (entry.kind === 'window') return WINDOW_VIEW_STATUS[entry.state];
  return getSlotStatus(
    {
      status: entry.status,
      publishAt: new Date(entry.publishAt),
      startAt: new Date(entry.startAt),
      holdCustomerId: entry.holdCustomerId,
      holdExpiresAt: entry.holdExpiresAt ? new Date(entry.holdExpiresAt) : null,
    },
    now,
  );
}

/** 지금 다른 고객이 결제 중(10분 홀딩)인지. 결제 중이면 [수정]·[마감]을 잠근다 */
export function onHold(slot: DashboardSlot, now: Date): boolean {
  return isSlotOnHold(
    {
      holdCustomerId: slot.holdCustomerId,
      holdExpiresAt: slot.holdExpiresAt ? new Date(slot.holdExpiresAt) : null,
    },
    now,
  );
}

/** 매물 목록 정렬(#358 5번, 11/12 점검 8-1). 목록 오른쪽 위에서 고르고, 지금 기준이 칸에 늘 보인다(11/18 정민석) */
export const DASHBOARD_SORTS = ['start_asc', 'start_desc', 'created_desc'] as const;
export type DashboardSort = (typeof DASHBOARD_SORTS)[number];

/** 처음 열면 시작 시각 빠른 순(정렬 고르기가 생기기 전의 순서) */
export const DEFAULT_DASHBOARD_SORT: DashboardSort = 'start_asc';

export const DASHBOARD_SORT_LABELS: Record<DashboardSort, string> = {
  start_asc: '시작 시각 빠른 순',
  start_desc: '시작 시각 늦은 순',
  created_desc: '등록 최신 순',
};

/** 주소의 sort 값. 모르는 값이나 없으면 기본 정렬 */
export function toDashboardSort(value: string | undefined): DashboardSort {
  return DASHBOARD_SORTS.find((sort) => sort === value) ?? DEFAULT_DASHBOARD_SORT;
}

/** 그 정렬의 대시보드 주소. 기본 정렬은 주소에 쓰지 않는다 */
export function dashboardHref(sort: DashboardSort): string {
  return sort === DEFAULT_DASHBOARD_SORT ? '/owner' : `/owner?sort=${sort}`;
}

const time = (iso: string) => new Date(iso).getTime();

/** 시작 시각이 같으면 시간대가 먼저(그 안의 예약 줄이 바로 아래에 온다) */
const windowFirst = (a: DashboardEntry, b: DashboardEntry) =>
  (a.kind === 'window' ? 0 : 1) - (b.kind === 'window' ? 0 : 1);

const startAsc = (a: DashboardEntry, b: DashboardEntry) =>
  time(a.startAt) - time(b.startAt) || windowFirst(a, b);

const COMPARE: Record<DashboardSort, (a: DashboardEntry, b: DashboardEntry) => number> = {
  start_asc: startAsc,
  start_desc: (a, b) => time(b.startAt) - time(a.startAt) || windowFirst(a, b),
  // 같은 시각에 등록했으면(예: 한 번에 여러 개) 시작 시각 빠른 순
  created_desc: (a, b) => time(b.createdAt) - time(a.createdAt) || startAsc(a, b),
};

/** 매물과 시간대를 한 목록으로 고른 정렬대로 놓는다(기본: 시작 시각 빠른 순) */
export function mergeEntries(
  slots: readonly DashboardSlot[],
  windows: readonly DashboardWindow[],
  sort: DashboardSort = DEFAULT_DASHBOARD_SORT,
): DashboardEntry[] {
  return [...windows, ...slots].sort(COMPARE[sort]);
}

/**
 * 오늘(한국 날짜) 시작하는 줄과 내일 이후 줄. 오늘 0시 전에 시작한 줄은 빼고, 순서 그대로.
 * 어제 시작해 밤 12시를 넘긴 시간대는 아직 팔고 있어서 끝날 때까지 오늘에 둔다(WINDOW-11)
 */
export function splitByDay<T extends Pick<DashboardEntry, 'kind' | 'startAt' | 'endAt'>>(
  entries: readonly T[],
  now: Date,
): Record<DashboardDay, T[]> {
  const today = startOfKstDay(now).getTime();
  const tomorrow = startOfKstTomorrow(now).getTime();
  const result: Record<DashboardDay, T[]> = { today: [], upcoming: [] };
  for (const entry of entries) {
    const start = time(entry.startAt);
    const ongoing = entry.kind === 'window' && time(entry.endAt) > now.getTime();
    if (start < today && !ongoing) continue;
    result[start < tomorrow ? 'today' : 'upcoming'].push(entry);
  }
  return result;
}

/** 상태별 개수(필터 칸에 보여준다) */
export function countByStatus(
  entries: readonly DashboardEntry[],
  now: Date,
): Record<SlotStatus, number> {
  const counts = Object.fromEntries(DASHBOARD_STATUSES.map((status) => [status, 0])) as Record<
    SlotStatus,
    number
  >;
  for (const entry of entries) counts[viewStatus(entry, now)] += 1;
  return counts;
}

/** 상태 필터로 거른 줄. 'all'이면 그대로 */
export function filterByStatus(
  entries: readonly DashboardEntry[],
  status: StatusFilter,
  now: Date,
): DashboardEntry[] {
  return status === 'all'
    ? [...entries]
    : entries.filter((entry) => viewStatus(entry, now) === status);
}

/** [전체] 탭의 구역 하나: 상태 필터로 거른 그날 줄 수, 보여줄 앞쪽 줄, [더보기]로 넘길 남은 수 */
export type AllTabSection = {
  day: DashboardDay;
  total: number;
  shown: DashboardEntry[];
  more: number;
};

/**
 * [전체] 탭(#358): 오늘·예정 순서로 구역을 나누고, 구역마다 상태 필터로 거른 뒤 앞에서부터 limit개만 보여준다.
 * 비어 있는 구역도 돌려준다(화면이 "오늘 시작하는 매물이 없어요" 한 줄을 그린다)
 */
export function allTabSections(
  byDay: Record<DashboardDay, readonly DashboardEntry[]>,
  status: StatusFilter,
  now: Date,
  limit: number = ALL_TAB_SECTION_LIMIT,
): AllTabSection[] {
  return (['today', 'upcoming'] as const).map((day) => {
    const matched = filterByStatus(byDay[day], status, now);
    return {
      day,
      total: matched.length,
      shown: matched.slice(0, limit),
      more: Math.max(matched.length - limit, 0),
    };
  });
}
