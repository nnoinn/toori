// 운영자 신고 화면(A-111)의 이름표와 주소. 화면과 테스트가 같이 쓴다.

import type { ReportReason, ReportStatus } from '@/db/schema/feedback';
import { formatKst } from '@/lib/time';
import { REPORT_REASON_LABELS, type ReportTargetKind } from '@/server/reports/rules';

import { slotDetailHref, windowDetailHref } from '../reservations/format';

export const REPORTS_PATH = '/admin/reports';

/** 탭: 확인 중 신고가 있는 대상 / 모든 대상 */
export const REPORT_TABS = ['open', 'all'] as const;
export type ReportTab = (typeof REPORT_TABS)[number];

export const REPORT_TAB_LABELS: Record<ReportTab, string> = { open: '확인 중', all: '모두' };

export function toReportTab(value: string | undefined): ReportTab {
  return value === 'all' ? 'all' : 'open';
}

/** 목록 주소. 기본값(확인 중, 검색어 없음, 1쪽)은 빼요 */
export function reportsHref(
  input: { tab?: ReportTab; query?: string; page?: number } = {},
): string {
  const params = new URLSearchParams();
  if (input.tab && input.tab !== 'open') params.set('tab', input.tab);
  if (input.query) params.set('q', input.query);
  if (input.page && input.page > 1) params.set('page', String(input.page));
  const query = params.toString();
  return query ? `${REPORTS_PATH}?${query}` : REPORTS_PATH;
}

export const REPORT_STATUS_LABELS: Record<ReportStatus, string> = {
  open: '확인 중',
  actioned: '조치함',
  dismissed: '문제 없음',
};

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
