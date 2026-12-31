// 운영자 알림 목록(#373 ⑤)의 탭·거르기·정렬과 주소(#1075 ⑥). 화면 문구는 format.ts에 있다

import { INQUIRY_SENDER_LABELS, type InquirySenderKind } from '../inquiries/format';
import { type DateRange, toDateRange } from '../list-filter';
import { pageValue, toListHref, valuesInHref } from '../list-href';
import { type SortRule, sortValue, toListSort } from '../list-sort';
import { toPageNumber, toSearchQuery } from '../lookup';
import {
  ISSUE_REASONS,
  type IssueReason,
  NOTIFICATION_ISSUE_TABS,
  NOTIFICATION_ISSUES_PATH,
  type NotificationIssueTab,
} from './format';

/** 받는 사람으로 거르기(주소 ?recipient=). 문의의 '보낸 사람'과 같은 두 가지다 */
export type RecipientKind = InquirySenderKind;
export const RECIPIENT_KIND_LABELS = INQUIRY_SENDER_LABELS;

/** 눌러서 정렬하는 표 제목은 생긴 시각 하나다. 두 탭 모두 최근에 생긴 것부터 본다 */
export type IssueSortColumn = 'created';
export const ISSUE_SORT_RULE: SortRule<IssueSortColumn> = {
  columns: { created: 'desc' },
  initial: { column: 'created', direction: 'desc' },
};

/** 알림 목록의 주소 값 */
export type NotificationIssueParams = DateRange & {
  tab: NotificationIssueTab;
  /** 정렬(주소 값, 예: created_desc) */
  sort: string;
  query: string;
  recipient: RecipientKind | null;
  /** 보내지 못한 이유. '기기 없음' 탭에는 이유가 없어서 늘 null */
  reason: IssueReason | null;
  page: number;
};

/** 주소 값 읽기. 모르는 탭과 정렬은 기본값이고, 모르는 받는 사람·이유와 틀린 날짜는 거르지 않으며, 틀린 쪽은 1쪽이다 */
export function toNotificationIssueParams(
  raw: Partial<Record<string, string | undefined>>,
): NotificationIssueParams {
  const tab = NOTIFICATION_ISSUE_TABS.find((value) => value === raw.tab) ?? 'failed';
  return {
    tab,
    sort: sortValue(toListSort(raw.sort, ISSUE_SORT_RULE)),
    query: toSearchQuery(raw.q),
    ...toDateRange(raw.from, raw.to),
    recipient: Object.hasOwn(RECIPIENT_KIND_LABELS, raw.recipient ?? '')
      ? (raw.recipient as RecipientKind)
      : null,
    reason: tab === 'failed' ? (ISSUE_REASONS.find((value) => value === raw.reason) ?? null) : null,
    page: toPageNumber(raw.page),
  };
}

/** 목록 주소. 기본값(보내지 못함, 최근 순, 1쪽)과 빈 값, 이유가 없는 탭의 이유는 주소에 넣지 않는다 */
export function notificationIssuesHref(input: Partial<NotificationIssueParams> = {}): string {
  const tab = input.tab ?? 'failed';
  return toListHref(NOTIFICATION_ISSUES_PATH, {
    tab: tab === 'failed' ? null : tab,
    q: input.query,
    sort: input.sort === sortValue(ISSUE_SORT_RULE.initial) ? null : input.sort,
    from: input.from,
    to: input.to,
    recipient: input.recipient,
    reason: tab === 'failed' ? input.reason : null,
    page: pageValue(input.page),
  });
}

/** 다른 탭의 주소. 검색어·거르기·정렬이 남고 1쪽부터 본다 */
export function issueTabHref(params: NotificationIssueParams, tab: NotificationIssueTab): string {
  return notificationIssuesHref({ ...params, tab, page: 1 });
}

/** 거르기 줄에서 고른 조건이 있는지. 탭과 검색어는 따로 보여서 세지 않는다 */
export function hasIssueFilter({ from, to, recipient, reason }: NotificationIssueParams): boolean {
  return Boolean(from || to || recipient || reason);
}

/** 거르기 줄의 조건만 지운 주소. 탭·검색어·정렬은 그대로 둔다 */
export function clearedIssuesHref({ tab, sort, query }: NotificationIssueParams): string {
  return notificationIssuesHref({ tab, sort, query });
}

/** 검색하거나 거르기를 바꿔도 그대로 보낼 값(탭·정렬). 기본값은 넣지 않는다 */
export function keptIssueValues({ tab, sort }: NotificationIssueParams): Record<string, string> {
  return valuesInHref(notificationIssuesHref({ tab, sort }));
}
