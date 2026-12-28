// 운영자 신고 화면(A-111)의 이름표와 주소. 화면과 테스트가 같이 쓴다.

import type { ReportReason, ReportStatus } from '@/db/schema/feedback';
import { formatKst } from '@/lib/time';
import { REPORT_REASON_LABELS, type ReportTargetKind } from '@/server/reports/rules';

import { toDateRange, toRegionCode } from '../list-filter';
import { pageValue, toListHref, valuesInHref } from '../list-href';
import { type SortRule, sortValue, toListSort } from '../list-sort';
import { toPageNumber, toSearchQuery } from '../lookup';
import { slotDetailHref, windowDetailHref } from '../reservations/format';

export const REPORTS_PATH = '/admin/reports';

/** 탭: 확인 중 신고가 있는 대상 / 모든 대상 */
export const REPORT_TABS = ['open', 'all'] as const;
export type ReportTab = (typeof REPORT_TABS)[number];

export const REPORT_TAB_LABELS: Record<ReportTab, string> = { open: '확인 중', all: '모두' };

/** 눌러서 정렬하는 표 제목(#1075). 처음에는 최근에 신고된 대상부터 */
export type ReportSortColumn = 'reporters' | 'latest';
export const REPORT_SORT: SortRule<ReportSortColumn> = {
  columns: { reporters: 'desc', latest: 'desc' },
  initial: { column: 'latest', direction: 'desc' },
};

/** 신고 목록의 주소 값 */
export type ReportListParams = {
  tab: ReportTab;
  /** 정렬(주소 값, 예: reporters_desc) */
  sort: string;
  query: string;
  /** 최근 신고한 날 */
  from: string | null;
  to: string | null;
  /** 대상 종류 */
  kind: ReportTargetKind | null;
  /** 샵이 있는 시·군·구 코드 */
  region: string | null;
  page: number;
};

/** 주소 값 읽기. 모르는 탭과 정렬은 기본값이고, 모르는 종류·지역과 틀린 날짜는 거르지 않으며, 틀린 쪽은 1쪽이다 */
export function toReportParams(raw: Partial<Record<string, string | undefined>>): ReportListParams {
  return {
    tab: raw.tab === 'all' ? 'all' : 'open',
    sort: sortValue(toListSort(raw.sort, REPORT_SORT)),
    query: toSearchQuery(raw.q),
    ...toDateRange(raw.from, raw.to),
    kind: Object.hasOwn(REPORT_TARGET_KIND_LABELS, raw.kind ?? '')
      ? (raw.kind as ReportTargetKind)
      : null,
    region: toRegionCode(raw.region),
    page: toPageNumber(raw.page),
  };
}

/** 목록 주소. 기본값(확인 중, 처음 정렬, 1쪽)과 빈 값은 주소에 넣지 않는다 */
export function reportsHref(input: Partial<ReportListParams> = {}): string {
  return toListHref(REPORTS_PATH, {
    tab: input.tab === 'open' ? null : input.tab,
    q: input.query,
    sort: input.sort === sortValue(REPORT_SORT.initial) ? null : input.sort,
    from: input.from,
    to: input.to,
    kind: input.kind,
    region: input.region,
    page: pageValue(input.page),
  });
}

/** 거르기 줄에서 고른 조건이 있는지. 탭과 검색어는 따로 보여서 세지 않는다 */
export function hasReportFilter({ from, to, kind, region }: ReportListParams): boolean {
  return Boolean(from || to || kind || region);
}

/** 거르기 줄의 조건만 지운 주소. 탭·검색어·정렬은 그대로 둔다 */
export function clearedReportsHref({ tab, sort, query }: ReportListParams): string {
  return reportsHref({ tab, sort, query });
}

/** 검색하거나 거르기를 바꿔도 그대로 보낼 값(탭·정렬). 기본값은 넣지 않는다 */
export function keptReportValues({ tab, sort }: ReportListParams): Record<string, string> {
  return valuesInHref(reportsHref({ tab, sort }));
}

export const REPORT_STATUS_LABELS: Record<ReportStatus, string> = {
  open: '확인 중',
  actioned: '조치함',
  dismissed: '문제 없음',
};

/** 한 대상에 들어온 신고를 상태마다 센 것(상태 칸의 배지). 0건인 상태는 뺀다 */
export function reportStatusCounts(row: {
  openCount: number;
  actionedCount: number;
  dismissedCount: number;
}): { status: ReportStatus; count: number }[] {
  const counts: { status: ReportStatus; count: number }[] = [
    { status: 'open', count: row.openCount },
    { status: 'actioned', count: row.actionedCount },
    { status: 'dismissed', count: row.dismissedCount },
  ];
  return counts.filter(({ count }) => count > 0);
}

export const REPORT_TARGET_KIND_LABELS: Record<ReportTargetKind, string> = {
  slot: '매물',
  window: '시간대 매물',
  shop: '샵',
};

/** 신고 대상 종류: 매물·시간대가 비어 있으면 샵 신고 */
export function reportTargetKind(row: {
  slotId: string | null;
  windowId: string | null;
}): ReportTargetKind {
  if (row.slotId) return 'slot';
  if (row.windowId) return 'window';
  return 'shop';
}

/** 대상의 운영자 상세 주소(조치는 거기 있는 기존 기능으로 한다) */
export function reportTargetHref(row: {
  shopId: string;
  slotId: string | null;
  windowId: string | null;
}): string {
  if (row.slotId) return slotDetailHref(row.slotId);
  if (row.windowId) return windowDetailHref(row.windowId);
  return `/admin/shops/${row.shopId}`;
}

/** 대상 이름. 매물은 "샵 메뉴 11/1(일) 13:00", 시간대는 "샵 11/1(일) 13:00 시간대", 샵은 샵 이름 */
export function reportTargetLabel(row: {
  shopName: string;
  slotId: string | null;
  windowId: string | null;
  menuName: string | null;
  slotStartAt: Date | null;
  windowStartAt: Date | null;
}): string {
  if (row.slotId) {
    return [row.shopName, row.menuName, row.slotStartAt ? formatKst(row.slotStartAt) : null]
      .filter(Boolean)
      .join(' ');
  }
  if (row.windowId) {
    return `${row.shopName} ${row.windowStartAt ? `${formatKst(row.windowStartAt)} ` : ''}시간대`;
  }
  return row.shopName;
}

/** 사유별 건수 한 줄. 많은 사유부터, 같으면 사유 목록 순서. 예: "가짜·과장 정보 2, 기타 1" */
export function reasonSummary(reasons: readonly string[]): string {
  const order = Object.keys(REPORT_REASON_LABELS);
  const counts = new Map<string, number>();
  for (const reason of reasons) counts.set(reason, (counts.get(reason) ?? 0) + 1);
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || order.indexOf(a[0]) - order.indexOf(b[0]))
    .map(([reason, count]) => {
      const label = REPORT_REASON_LABELS[reason as ReportReason] ?? reason;
      return `${label} ${count}`;
    })
    .join(', ');
}
