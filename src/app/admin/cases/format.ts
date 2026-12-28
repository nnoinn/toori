// 운영자의 '이의제기·신고·문의' 화면 하나(#1075 ④)의 탭 이름·주소·홈 카드 글. 화면과 테스트가 같이 쓴다.
// 화면 주소는 합치기 전 그대로 종류마다 따로 둔다. 예전 링크와 운영자 기록의 링크가 계속 열린다

import { formatKstDateTime } from '@/lib/time';

import { disputesHref } from '../disputes/list-params';
import { optionRefundsHref } from '../disputes/option-refunds/format';
import { inquiriesHref } from '../inquiries/format';
import { reportsHref } from '../reports/format';

/** 화면 제목. 왼쪽 메뉴(admin-nav.tsx)와 같은 이름이다 */
export const CASES_TITLE = '이의제기·신고·문의';

/** 탭 순서. 답할 때까지 정산이 멈추는 두 가지를 먼저 둔다 */
export const CASE_KINDS = ['disputes', 'option-refunds', 'reports', 'inquiries'] as const;
export type CaseKind = (typeof CASE_KINDS)[number];

export const CASE_KIND_LABELS: Record<CaseKind, string> = {
  disputes: '이의제기',
  'option-refunds': '옵션 환불 신청',
  reports: '신고',
  inquiries: '문의',
};

/** 종류마다 처리할 것. 신고는 같은 대상끼리 묶어서 처리하므로 count가 대상 수다 */
export type CaseSummary = {
  count: number;
  /** 가장 오래 기다린 것의 시각. 신고는 세지 않는다 */
  oldestAt?: Date | null;
  /** 신고만: 그 대상들에 들어온 확인 중 신고 수 */
  reports?: number;
};
export type CaseSummaries = Record<CaseKind, CaseSummary>;

/**
 * 네 탭의 상태 배지 색: 처리할 것(확인 중·접수됨)은 연한 주황, 끝난 것은 회색. 매물·예약의 상태 배지와 같은 뜻이다(#587).
 * 상태를 빨간 글자로 적지 않는다(12/29 nnoinn). 빨간 글자는 오류로 읽힌다
 */
export function caseStatusBadge(open: boolean): 'warning' | 'muted' {
  return open ? 'warning' : 'muted';
}

/** 그 종류의 첫 탭(처리할 것)을 여는 주소. 검색어는 다른 종류로 옮겨도 남는다 */
export function caseListHref(kind: CaseKind, query = ''): string {
  if (kind === 'disputes') return disputesHref({ query });
  if (kind === 'option-refunds') return optionRefundsHref({ query });
  if (kind === 'reports') return reportsHref({ query });
  return inquiriesHref({ query });
}

/** 홈 카드의 수. 신고는 대상 수라서 '곳'으로 센다 */
export function caseCountText(kind: CaseKind, { count }: CaseSummary): string {
  return `${count.toLocaleString('ko-KR')}${kind === 'reports' ? '곳' : '건'}`;
}

/** 홈 카드에서 수 아래에 적는 말. 처리할 것이 없으면 null */
export function caseNote(summary: CaseSummary): string | null {
  if (summary.count === 0) return null;
  if (summary.reports !== undefined) {
    return `들어온 신고 ${summary.reports.toLocaleString('ko-KR')}건`;
  }
  return summary.oldestAt ? `가장 오래된 접수 ${formatKstDateTime(summary.oldestAt)}` : null;
}

export function totalCases(summaries: CaseSummaries): number {
  return CASE_KINDS.reduce((sum, kind) => sum + summaries[kind].count, 0);
}
