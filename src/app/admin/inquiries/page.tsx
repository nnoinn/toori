import { Suspense } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';

import { Badge } from '@/components/ui/badge';
import { Pagination } from '@/components/ui/pagination';
import { formatReservationCode } from '@/components/ui/reservation-code';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState } from '@/components/ui/state';
import { getDb } from '@/db';
import { getRequestNow } from '@/lib/request-time';
import { firstParam, type SearchValue } from '@/lib/search-params';
import { formatKstDateTime } from '@/lib/time';
import { cn } from '@/lib/utils';
import { recordAdminAccess } from '@/server/admin/access-log';
import { ensureAdminPage } from '@/server/auth';
import { INQUIRY_CATEGORY_LABELS, INQUIRY_STATUS_LABELS } from '@/server/inquiries/rules';

import { CaseHeader } from '../cases/case-header';
import { caseStatusBadge } from '../cases/format';
import { DateRangeFields, FilterForm, SelectField } from '../filter-form';
import { toListSort } from '../list-sort';
import { SearchField } from '../search-form';
import { SortableHead } from '../sortable-head';
import {
  clearedInquiriesHref,
  hasInquiryFilter,
  INQUIRIES_PATH,
  INQUIRY_SENDER_LABELS,
  INQUIRY_TAB_LABELS,
  INQUIRY_TABS,
  type InquiryCounts,
  type InquiryTab,
  inquiriesHref,
  inquiryHref,
  inquirySortRule,
  inquiryTabHref,
  keptInquiryValues,
  senderHref,
  senderKindLabel,
  senderLabel,
  toInquiryParams,
  weeklyCountText,
} from './format';
import {
  type AdminInquiryRow,
  countInquiries,
  selectAdminInquiries,
  selectWeeklyInquiryCounts,
} from './queries';

export const metadata: Metadata = { title: '문의' };

type SearchParams = Promise<
  Record<'tab' | 'q' | 'sort' | 'from' | 'to' | 'category' | 'sender' | 'page', SearchValue>
>;

/** 검색 칸과 거르기 줄을 한 번에 보내는 폼 */
const FILTER_FORM = 'inquiry-filter';

const HEAD_CELL = 'px-4 py-3 font-medium whitespace-nowrap';
const CELL = 'px-4 py-3';

const TAB_DESCRIPTIONS: Record<InquiryTab, string> = {
  open: '답변을 기다리는 문의예요. 처음에는 받은 순서대로(오래된 것부터) 보여 줘요. 줄을 눌러 내용을 보고 답변해 주세요.',
  all: '받은 모든 문의예요(처음에는 최근 것부터). 답변은 한 번만 할 수 있고, 더 물을 것이 있으면 고객·원장님이 새 문의로 보내요.',
};

// 문의 (A-116). '이의제기·신고·문의'의 넷째 탭(#1075). 주소: /admin/inquiries?tab=open|all&q=검색어&sort=열_순서&from=&to=(받은 날)&category=유형&sender=customer|owner&page=
// 고객(C-109)·원장님(S-413)이 보낸 문의를 20줄씩 보여 주고, 줄을 누르면 상세(/admin/inquiries/{id})에서 답변한다.
// 내용에 개인정보가 있을 수 있어 목록을 볼 때 열람 기록을 남긴다
export default function AdminInquiriesPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <main className="flex flex-1 flex-col gap-4 p-6">
      <CaseHeader kind="inquiries" searchParams={searchParams}>
        고객과 원장님이 앱에서 보낸 문의예요. 답변하면 문의한 계정에 알림이 가요.
      </CaseHeader>
      <Suspense fallback={<ListSkeleton />}>
        <Inquiries searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function Inquiries({ searchParams }: { searchParams: SearchParams }) {
  const admin = await ensureAdminPage();
  const raw = await searchParams;
  const asked = toInquiryParams({
    tab: firstParam(raw.tab),
    q: firstParam(raw.q),
    sort: firstParam(raw.sort),
    from: firstParam(raw.from),
    to: firstParam(raw.to),
    category: firstParam(raw.category),
    sender: firstParam(raw.sender),
    page: firstParam(raw.page),
  });
  const { tab, query, category, sender } = asked;
  await recordAdminAccess(admin.userId, {
    action: 'search',
    targetType: 'list',
    path: inquiriesHref({ ...asked, query: '' }),
    query,
  });
  const db = getDb();
  const [openTotal, allTotal, weekly] = await Promise.all([
    countInquiries(db, 'open', asked),
    countInquiries(db, 'all', asked),
    selectWeeklyInquiryCounts(db, await getRequestNow()),
  ]);
  const totals: Record<InquiryTab, number> = { open: openTotal, all: allTotal };
  const rule = inquirySortRule(tab);
  const sort = toListSort(asked.sort, rule);
  const result = await selectAdminInquiries(db, { ...asked, sort, total: totals[tab] });
  const params = { ...asked, page: result.page };
  const filtered = hasInquiryFilter(params);

  return (
    <div className="flex flex-col gap-4">
      <dl className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
        <WeeklyCount label="이번 주" counts={weekly.thisWeek} />
        <WeeklyCount label="지난주" counts={weekly.lastWeek} />
      </dl>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="문의 종류" className="flex gap-2">
          {INQUIRY_TABS.map((item) => (
            <Link
              key={item}
              href={inquiryTabHref(params, item)}
              aria-current={item === tab ? 'page' : undefined}
              className={cn(
                'rounded-full px-3 py-1 text-sm ring-1 ring-foreground/10',
                item === tab ? 'bg-primary text-primary-foreground' : 'bg-card hover:bg-muted',
              )}
            >
              {INQUIRY_TAB_LABELS[item]} {totals[item].toLocaleString('ko-KR')}
            </Link>
          ))}
        </nav>
        <SearchField
          formId={FILTER_FORM}
          query={query}
          label="문의 검색"
          placeholder="보낸 사람, 샵 이름, 문의 내용, 예약번호"
        />
      </div>
      <FilterForm
        id={FILTER_FORM}
        action={INQUIRIES_PATH}
        hidden={keptInquiryValues(params)}
        clearHref={filtered ? clearedInquiriesHref(params) : null}
      >
        <DateRangeFields range={params} startLabel="받은 날 시작" endLabel="받은 날 끝" />
        <SelectField label="유형" name="category" value={category ?? ''}>
          <option value="">모든 유형</option>
          {Object.entries(INQUIRY_CATEGORY_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </SelectField>
        <SelectField label="보낸 사람" name="sender" value={sender ?? ''}>
          <option value="">모두</option>
          {Object.entries(INQUIRY_SENDER_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </SelectField>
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
        <InquiriesTable
          rows={result.rows}
          receivedHead={
            <SortableHead
              label="받은 시각"
              column="received"
              rule={rule}
              sort={sort}
              href={(value) => inquiriesHref({ ...params, sort: value, page: 1 })}
              className={HEAD_CELL}
            />
          }
        />
      ) : (
        <EmptyState
          title={
            query
              ? `'${query}'에 맞는 문의가 없어요`
              : filtered
                ? '맞는 문의가 없어요'
                : tab === 'open'
                  ? '답변을 기다리는 문의가 없어요'
                  : '아직 받은 문의가 없어요'
          }
          className="rounded-xl bg-card py-8"
        />
      )}
      <Pagination
        page={result.page}
        pageCount={result.pageCount}
        href={(page) => inquiriesHref({ ...params, page })}
      />
    </div>
  );
}

/** 한 주에 받은 유형별 문의 수. 아래 탭·검색·거르기와 상관없이 모두 센다(#703) */
function WeeklyCount({ label, counts }: { label: string; counts: InquiryCounts }) {
  return (
    <div className="flex gap-1.5">
      <dt className="text-muted-foreground">{label}</dt>
      <dd>{weeklyCountText(counts)}</dd>
    </div>
  );
}

function InquiriesTable({
  rows,
  receivedHead,
}: {
  rows: AdminInquiryRow[];
  /** 눌러서 정렬하는 '받은 시각' 제목 */
  receivedHead: React.ReactNode;
}) {
  return (
    <div className="relative overflow-x-auto rounded-xl bg-card ring-1 ring-foreground/10">
      <table className="w-full text-sm">
        <thead className="text-left text-muted-foreground">
          <tr className="border-b">
            {receivedHead}
            <th className={HEAD_CELL}>보낸 사람</th>
            <th className={HEAD_CELL}>유형</th>
            <th className={HEAD_CELL}>내용</th>
            <th className={HEAD_CELL}>관련 예약</th>
            <th className={HEAD_CELL}>상태</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} className="border-b align-top last:border-b-0">
              <td className={cn(CELL, 'whitespace-nowrap')}>{formatKstDateTime(row.createdAt)}</td>
              <td className={cn(CELL, 'whitespace-nowrap')}>
                <p className="text-xs text-muted-foreground">{senderKindLabel(row.sender)}</p>
                <Link href={senderHref(row.sender)} className="hover:underline">
                  {senderLabel(row.sender)}
                </Link>
              </td>
              <td className={cn(CELL, 'whitespace-nowrap')}>
                {INQUIRY_CATEGORY_LABELS[row.category]}
              </td>
              <td className={CELL}>
                <Link
                  href={inquiryHref(row.id)}
                  className="font-medium break-words hover:underline"
                >
                  {row.bodyPreview}
                </Link>
                {row.photoCount > 0 ? (
                  <p className="text-xs text-muted-foreground">사진 {row.photoCount}장</p>
                ) : null}
              </td>
              <td className={cn(CELL, 'whitespace-nowrap')}>
                {row.reservation ? (
                  <Link
                    href={`/admin/reservations/${row.reservation.id}`}
                    className="hover:underline"
                  >
                    {formatReservationCode(row.reservation.code)}
                  </Link>
                ) : (
                  <span className="text-muted-foreground">없음</span>
                )}
              </td>
              <td className={cn(CELL, 'whitespace-nowrap')}>
                <Badge variant={caseStatusBadge(row.status === 'open')}>
                  {INQUIRY_STATUS_LABELS[row.status]}
                </Badge>
                {row.answeredAt ? (
                  <p className="text-xs text-muted-foreground">
                    {formatKstDateTime(row.answeredAt)}
                  </p>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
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
