import { Suspense } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';

import { Pagination } from '@/components/ui/pagination';
import { DetailLink, SelectableRow, SelectableRows } from '@/components/ui/selectable-rows';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState } from '@/components/ui/state';
import { getDb } from '@/db';
import { getRequestNow } from '@/lib/request-time';
import { firstParam, type SearchValue } from '@/lib/search-params';
import { formatKstDateTime } from '@/lib/time';
import { cn } from '@/lib/utils';
import { recordAdminAccess } from '@/server/admin/access-log';
import { ensureAdminPage } from '@/server/auth';
import { NOTIFICATION_INBOX_DAYS } from '@/server/policy';

import { DateRangeFields, FilterForm, SelectField } from '../filter-form';
import { senderKindLabel } from '../inquiries/format';
import { toListSort } from '../list-sort';
import { SearchField } from '../search-form';
import { SortableHead } from '../sortable-head';
import {
  ISSUE_REASON_LABELS,
  ISSUE_REASONS,
  labelPushErrors,
  NO_TITLE_LABEL,
  NOTIFICATION_ISSUE_TAB_LABELS,
  NOTIFICATION_ISSUE_TABS,
  NOTIFICATION_ISSUES_PATH,
  notificationHref,
  type NotificationIssueTab,
} from './format';
import {
  clearedIssuesHref,
  hasIssueFilter,
  ISSUE_SORT_RULE,
  issueTabHref,
  keptIssueValues,
  notificationIssuesHref,
  RECIPIENT_KIND_LABELS,
  toNotificationIssueParams,
} from './list-params';
import { NotificationHeader } from './notification-header';
import {
  countMatchingIssues,
  type NotificationIssueRow,
  selectNotificationIssues,
} from './queries';
import { recipientLabel } from './recipient';
import { ResendAction } from './resend-action';

export const metadata: Metadata = { title: '알림 목록' };

type SearchParams = Promise<
  Record<'tab' | 'q' | 'sort' | 'from' | 'to' | 'recipient' | 'reason' | 'page', SearchValue>
>;

/** 검색 칸과 거르기 줄을 한 번에 보내는 폼 */
const FILTER_FORM = 'notification-filter';

const HEAD_CELL = 'px-4 py-3 font-medium whitespace-nowrap';
const CELL = 'px-4 py-3';

const TAB_DESCRIPTIONS: Record<NotificationIssueTab, string> = {
  failed:
    '푸시 알림을 켠 기기로 보냈는데 한 기기도 받지 못한 알림이에요. 알림함에는 남아 있어요. 구독이 끝난 기기는 지웠어요.',
  no_device:
    '보낼 때 그 계정에 푸시 알림을 켠 기기가 없어서 알림함에만 남은 알림이에요. 그 뒤에 기기를 켰으면 다시 보낼 수 있어요.',
};

// 알림 목록 (#373 ⑤). '알림' 메뉴의 둘째 탭(#1075 ⑥). 주소: /admin/notifications?tab=failed|no_device&q=검색어&sort=created_순서&from=&to=(생긴 날)&recipient=customer|owner&reason=이유(보내지 못함만)&page=
// 알림함 기간(최근 90일) 안에 보내지 못한 알림과 받을 기기가 없던 알림을 20줄씩 보여 준다(처음에는 최근 것부터).
// 내용은 한 줄만 보여 주고, 줄을 두 번 누르거나 [상세]를 누르면 알림 상세([notificationId])에서 모두 본다(#1240).
// [다시 보내기]는 지금 그 계정의 푸시 알림 기기로 푸시를 한 번 더 보낸다(사유 필수, 운영자 처리 기록)
export default function AdminNotificationsPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <main className="flex flex-1 flex-col gap-6 p-6">
      <NotificationHeader section="list">
        최근 {NOTIFICATION_INBOX_DAYS}일 동안 푸시 알림이 가지 않은 알림이에요. 모든 알림은 받는
        계정의 알림함에 남아 있고, 여기서는 푸시만 다시 보내요.
      </NotificationHeader>
      <Suspense fallback={<ListSkeleton />}>
        <Issues searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function Issues({ searchParams }: { searchParams: SearchParams }) {
  const admin = await ensureAdminPage();
  const raw = await searchParams;
  const asked = toNotificationIssueParams({
    tab: firstParam(raw.tab),
    q: firstParam(raw.q),
    sort: firstParam(raw.sort),
    from: firstParam(raw.from),
    to: firstParam(raw.to),
    recipient: firstParam(raw.recipient),
    reason: firstParam(raw.reason),
    page: firstParam(raw.page),
  });
  const { tab, query } = asked;
  await recordAdminAccess(admin.userId, {
    action: 'search',
    targetType: 'list',
    path: notificationIssuesHref({ ...asked, query: '' }),
    query,
  });
  const db = getDb();
  const now = await getRequestNow();
  const totals = await countMatchingIssues(db, now, asked);
  const sort = toListSort(asked.sort, ISSUE_SORT_RULE);
  const result = await selectNotificationIssues(db, { ...asked, sort, now, total: totals[tab] });
  const params = { ...asked, page: result.page };
  const filtered = hasIssueFilter(params);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="알림 종류" className="flex gap-2">
          {NOTIFICATION_ISSUE_TABS.map((item) => (
            <Link
              key={item}
              href={issueTabHref(params, item)}
              aria-current={item === tab ? 'page' : undefined}
              className={cn(
                'rounded-full px-3 py-1 text-sm ring-1 ring-foreground/10',
                item === tab ? 'bg-primary text-primary-foreground' : 'bg-card hover:bg-muted',
              )}
            >
              {NOTIFICATION_ISSUE_TAB_LABELS[item]} {totals[item].toLocaleString('ko-KR')}
            </Link>
          ))}
        </nav>
        <SearchField
          formId={FILTER_FORM}
          query={query}
          label="알림 검색"
          placeholder="받는 사람 이름, 샵 이름"
        />
      </div>
      <FilterForm
        id={FILTER_FORM}
        action={NOTIFICATION_ISSUES_PATH}
        hidden={keptIssueValues(params)}
        clearHref={filtered ? clearedIssuesHref(params) : null}
      >
        <DateRangeFields range={params} startLabel="생긴 날 시작" endLabel="생긴 날 끝" />
        <SelectField label="받는 사람" name="recipient" value={params.recipient ?? ''}>
          <option value="">모두</option>
          {Object.entries(RECIPIENT_KIND_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </SelectField>
        {tab === 'failed' ? (
          <SelectField label="이유" name="reason" value={params.reason ?? ''}>
            <option value="">모든 이유</option>
            {ISSUE_REASONS.map((value) => (
              <option key={value} value={value}>
                {ISSUE_REASON_LABELS[value]}
              </option>
            ))}
          </SelectField>
        ) : null}
      </FilterForm>
      <p className="text-sm text-muted-foreground">{TAB_DESCRIPTIONS[tab]}</p>
      {query || filtered ? (
        <p className="text-sm text-muted-foreground">
          찾은{' '}
          <span className="font-medium text-foreground">
            {result.total.toLocaleString('ko-KR')}건
          </span>
        </p>
      ) : null}
      {result.rows.length > 0 ? (
        <IssuesTable
          tab={tab}
          rows={result.rows}
          createdHead={
            <SortableHead
              label="생긴 시각"
              column="created"
              rule={ISSUE_SORT_RULE}
              sort={sort}
              href={(value) => notificationIssuesHref({ ...params, sort: value, page: 1 })}
              className={HEAD_CELL}
            />
          }
        />
      ) : (
        <EmptyState
          title={
            query
              ? `'${query}'에 맞는 알림이 없어요`
              : filtered
                ? '맞는 알림이 없어요'
                : `${NOTIFICATION_ISSUE_TAB_LABELS[tab]} 알림이 없어요`
          }
          className="rounded-xl bg-card py-8"
        />
      )}
      <Pagination
        page={result.page}
        pageCount={result.pageCount}
        href={(page) => notificationIssuesHref({ ...params, page })}
      />
    </div>
  );
}

function IssuesTable({
  tab,
  rows,
  createdHead,
}: {
  tab: NotificationIssueTab;
  rows: NotificationIssueRow[];
  /** 눌러서 정렬하는 '생긴 시각' 제목 */
  createdHead: React.ReactNode;
}) {
  return (
    <div className="relative overflow-x-auto rounded-xl bg-card ring-1 ring-foreground/10">
      <table className="w-full text-sm">
        <thead className="text-left text-muted-foreground">
          <tr className="border-b">
            {createdHead}
            <th className={HEAD_CELL}>받는 사람</th>
            <th className={HEAD_CELL}>알림</th>
            {tab === 'failed' ? <th className={HEAD_CELL}>이유</th> : null}
            <th className={HEAD_CELL}>알림함</th>
            <th className={HEAD_CELL}>지금 기기</th>
            <th className={HEAD_CELL}>
              <span className="sr-only">다시 보내기와 상세</span>
            </th>
          </tr>
        </thead>
        <SelectableRows>
          {rows.map((row) => (
            <SelectableRow
              key={row.notificationId}
              id={row.notificationId}
              href={notificationHref(row.notificationId)}
              className="align-top"
            >
              <td className={cn(CELL, 'whitespace-nowrap')}>{formatKstDateTime(row.createdAt)}</td>
              <td className={cn(CELL, 'w-1/4 min-w-48 wrap-anywhere break-keep')}>
                {row.recipient ? (
                  <span className="text-muted-foreground">{senderKindLabel(row.recipient)}</span>
                ) : null}{' '}
                {recipientLabel(row.recipient)}
              </td>
              {/* 남는 너비를 모두 쓰고, 넘치면 …으로 줄인다. 최대 너비가 0이어야 긴 내용이 표를 넓히지 않는다 */}
              <td className={cn(CELL, 'w-full max-w-0 min-w-44')}>
                <p className="truncate font-medium">{row.title || NO_TITLE_LABEL}</p>
                {row.body ? <p className="truncate text-muted-foreground">{row.body}</p> : null}
              </td>
              {tab === 'failed' ? (
                <td className={cn(CELL, 'min-w-36 break-keep')}>{labelPushErrors(row.error)}</td>
              ) : null}
              <td className={cn(CELL, 'whitespace-nowrap')}>{row.readAt ? '읽음' : '안 읽음'}</td>
              <td className={cn(CELL, 'whitespace-nowrap')}>
                {row.devices > 0 ? `${row.devices}대` : '없음'}
              </td>
              <td className={CELL}>
                <div className="flex items-center justify-end gap-2 whitespace-nowrap">
                  {row.devices > 0 ? (
                    <ResendAction notificationId={row.notificationId} title={row.title} />
                  ) : null}
                  <DetailLink
                    href={notificationHref(row.notificationId)}
                    label={`${row.title || NO_TITLE_LABEL} 알림 상세`}
                  />
                </div>
              </td>
            </SelectableRow>
          ))}
        </SelectableRows>
      </table>
    </div>
  );
}

function ListSkeleton() {
  return (
    <div className="flex flex-col gap-3">
      <Skeleton className="h-8 w-56" />
      <Skeleton className="h-40 w-full rounded-xl" />
    </div>
  );
}
