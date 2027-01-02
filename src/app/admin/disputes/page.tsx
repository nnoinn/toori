import { Suspense } from 'react';
import { formatReservationCode } from '@/components/ui/reservation-code';
import type { Metadata } from 'next';
import Link from 'next/link';

import { Badge } from '@/components/ui/badge';
import { Pagination } from '@/components/ui/pagination';
import { DetailLink, SelectableRow, SelectableRows } from '@/components/ui/selectable-rows';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState } from '@/components/ui/state';
import { getDb } from '@/db';
import { firstParam, type SearchValue } from '@/lib/search-params';
import { formatKstDateTime } from '@/lib/time';
import { cn } from '@/lib/utils';
import { recordAdminAccess } from '@/server/admin/access-log';
import { ensureAdminPage } from '@/server/auth';

import { CaseHeader } from '../cases/case-header';
import { caseStatusBadge } from '../cases/format';
import { selectShopRegions } from '../filter-condition';
import { DateRangeFields, FilterForm, RegionField, SelectField } from '../filter-form';
import { SearchField } from '../search-form';
import { SortableHead } from '../sortable-head';
import { DISPUTE_CHANNEL_LABELS, DISPUTE_TYPE_LABELS, labelDisputeStatus } from './format';
import {
  clearedDisputesHref,
  DISPUTE_FILTER_LABELS,
  DISPUTE_FILTERS,
  DISPUTES_PATH,
  type DisputeSortColumn,
  disputeSortRule,
  disputesHref,
  disputeTabHref,
  hasDisputeFilter,
  keptDisputeValues,
  toDisputeParams,
  toDisputeSort,
} from './list-params';
import { selectDisputes } from './queries';
import { NAME_CELL, PERSON_CELL, TableBox } from '../table-box';

export const metadata: Metadata = { title: '이의제기' };

type SearchParams = Promise<
  Record<'status' | 'q' | 'sort' | 'from' | 'to' | 'type' | 'region' | 'page', SearchValue>
>;

/** 검색 칸과 거르기 줄을 한 번에 보내는 폼 */
const FILTER_FORM = 'dispute-filter';

const HEAD_CELL = 'px-3 py-3 font-medium';
const CELL = 'px-3 py-3';

// 이의제기 목록 (A-104, W19 ②). 주소: /admin/disputes?status=open|resolved|all&q=검색어&sort=열_순서&from=&to=(받은 날)&type=종류&region=시·군·구 코드&page=쪽.
// '이의제기·신고·문의'의 첫 탭이다(#1075). 줄을 한 번 누르면 선택, 두 번 누르거나 줄 끝 [상세]를 누르면 상세(#360 1번, 11/15 nnoinn).
// 한 쪽에 20건씩 끝까지 보고, 탭·검색·거르기·정렬을 바꾸면 1쪽부터 다시 본다(#1010, #1075).
// 확인 중(open)인 이의제기가 있는 거래는 정산이 보류된다(#350). 카카오톡 채널 건은 예약 상세의 [이의제기 등록]에서 등록한다
export default function AdminDisputesPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <main className="flex flex-1 flex-col gap-4 p-6">
      <CaseHeader kind="disputes" searchParams={searchParams}>
        확인 중인 이의제기가 있는 거래는 결론을 기록할 때까지 정산이 보류돼요. 카카오톡 채널로 받은
        건은 매물·예약에서 예약을 찾아 [이의제기 등록]으로 남겨 주세요.
      </CaseHeader>
      <Suspense fallback={<ListSkeleton />}>
        <List searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function List({ searchParams }: { searchParams: SearchParams }) {
  const admin = await ensureAdminPage();
  const raw = await searchParams;
  const asked = toDisputeParams({
    status: firstParam(raw.status),
    q: firstParam(raw.q),
    sort: firstParam(raw.sort),
    from: firstParam(raw.from),
    to: firstParam(raw.to),
    type: firstParam(raw.type),
    region: firstParam(raw.region),
    page: firstParam(raw.page),
  });
  const { filter, query, type, region } = asked;
  await recordAdminAccess(admin.userId, {
    action: 'search',
    targetType: 'list',
    path: disputesHref({ ...asked, query: '' }),
    query,
  });
  const db = getDb();
  const sort = toDisputeSort(asked.sort, filter);
  const [{ rows, total, page, pageCount }, regions] = await Promise.all([
    selectDisputes(db, { ...asked, sort }),
    selectShopRegions(db),
  ]);
  const params = { ...asked, page };
  const filtered = hasDisputeFilter(params);
  const head = (column: DisputeSortColumn, label: string) => (
    <SortableHead
      label={label}
      column={column}
      rule={disputeSortRule(filter)}
      sort={sort}
      href={(value) => disputesHref({ ...params, sort: value, page: 1 })}
      className={HEAD_CELL}
    />
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="이의제기 상태" className="flex gap-2">
          {DISPUTE_FILTERS.map((value) => (
            <Link
              key={value}
              href={disputeTabHref(params, value)}
              aria-current={value === filter ? 'page' : undefined}
              className={chipClass(value === filter)}
            >
              {DISPUTE_FILTER_LABELS[value]}
            </Link>
          ))}
        </nav>
        <SearchField
          formId={FILTER_FORM}
          query={query}
          label="이의제기 검색"
          placeholder="예약번호, 샵 이름, 손님"
        />
      </div>
      <FilterForm
        id={FILTER_FORM}
        action={DISPUTES_PATH}
        hidden={keptDisputeValues(params)}
        clearHref={filtered ? clearedDisputesHref(params) : null}
      >
        <DateRangeFields range={params} startLabel="받은 날 시작" endLabel="받은 날 끝" />
        <SelectField label="종류" name="type" value={type ?? ''}>
          <option value="">모든 종류</option>
          {Object.entries(DISPUTE_TYPE_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </SelectField>
        <RegionField regions={regions} value={region} />
      </FilterForm>
      <p className="text-sm text-muted-foreground">
        {query || filtered ? '찾은' : '모두'}{' '}
        <span className="font-medium text-foreground">{total.toLocaleString('ko-KR')}건</span>
      </p>
      {rows.length === 0 ? (
        <EmptyState
          title={
            query
              ? `'${query}'에 맞는 이의제기가 없어요`
              : filter === 'open' && !filtered
                ? '확인 중인 이의제기가 없어요'
                : '맞는 이의제기가 없어요'
          }
          className="rounded-xl bg-card"
        />
      ) : (
        <TableBox>
          {/* 최소 폭을 두지 않아 샵·손님 칸이 줄바꿈되며 화면 폭에 맞춘다(1280 화면에서 가로로 밀리지 않게) */}
          <table className="w-full text-sm">
            <thead className="text-left text-muted-foreground">
              <tr className="border-b">
                {head('received', '받은 시각')}
                <th className={HEAD_CELL}>예약번호</th>
                {head('shop', '샵')}
                <th className={HEAD_CELL}>손님</th>
                <th className={HEAD_CELL}>종류</th>
                <th className={HEAD_CELL}>경로</th>
                <th className={HEAD_CELL}>상태</th>
                {filter === 'resolved' ? head('handled', '결론 시각') : null}
                <th className={HEAD_CELL}>
                  <span className="sr-only">상세</span>
                </th>
              </tr>
            </thead>
            <SelectableRows>
              {rows.map((row) => {
                const href = `/admin/disputes/${row.disputeId}`;
                return (
                  <SelectableRow key={row.disputeId} id={row.disputeId} href={href}>
                    <td className={cn(CELL, 'whitespace-nowrap')}>
                      {formatKstDateTime(row.receivedAt)}
                    </td>
                    <td className={cn(CELL, 'font-medium whitespace-nowrap')}>
                      {formatReservationCode(row.reservationCode)}
                    </td>
                    <td className={cn(CELL, NAME_CELL)}>{row.shopName}</td>
                    <td className={cn(CELL, PERSON_CELL)}>{row.customerName}</td>
                    <td className={CELL}>{DISPUTE_TYPE_LABELS[row.type]}</td>
                    <td className={CELL}>{DISPUTE_CHANNEL_LABELS[row.channel]}</td>
                    <td className={CELL}>
                      <Badge variant={caseStatusBadge(row.status === 'open')}>
                        {labelDisputeStatus(row.status, row.outcome)}
                      </Badge>
                    </td>
                    {filter === 'resolved' ? (
                      <td className={cn(CELL, 'whitespace-nowrap')}>
                        {row.handledAt ? formatKstDateTime(row.handledAt) : '-'}
                      </td>
                    ) : null}
                    <td className={cn(CELL, 'text-right')}>
                      <DetailLink
                        href={href}
                        label={`이의제기 ${formatReservationCode(row.reservationCode)} 상세`}
                      />
                    </td>
                  </SelectableRow>
                );
              })}
            </SelectableRows>
          </table>
        </TableBox>
      )}
      <Pagination
        page={page}
        pageCount={pageCount}
        href={(value) => disputesHref({ ...params, page: value })}
      />
    </div>
  );
}

function chipClass(active: boolean) {
  return cn(
    'rounded-full px-3 py-1 text-sm ring-1 ring-foreground/10',
    active ? 'bg-primary text-primary-foreground' : 'bg-card hover:bg-muted',
  );
}

function ListSkeleton() {
  return (
    <div className="flex flex-col gap-4" aria-busy="true" aria-label="불러오는 중">
      <Skeleton className="h-8 w-72" />
      <Skeleton className="h-64 w-full rounded-xl" />
    </div>
  );
}
