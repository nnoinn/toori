import { Suspense } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Pagination } from '@/components/ui/pagination';
import { DetailLink, SelectableRow, SelectableRows } from '@/components/ui/selectable-rows';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState } from '@/components/ui/state';
import { getDb } from '@/db';
import { formatWon } from '@/lib/format';
import { firstParam, type SearchValue } from '@/lib/search-params';
import { formatKstDateTime } from '@/lib/time';
import { cn } from '@/lib/utils';
import { recordAdminAccess } from '@/server/admin/access-log';
import { ensureAdminPage } from '@/server/auth';

import { selectShopRegions } from '../filter-condition';
import { DateRangeFields, FilterForm, RegionField } from '../filter-form';
import { toListSort } from '../list-sort';
import type { PageResult } from '../lookup';
import { SearchField } from '../search-form';
import { SortableHead } from '../sortable-head';
import {
  clearedSettlementsHref,
  hasSettlementFilter,
  keptSettlementValues,
  SETTLEMENT_FILTER_LABELS,
  SETTLEMENT_FILTERS,
  SETTLEMENT_HOLDS_ANCHOR,
  SETTLEMENT_LIST_ANCHOR,
  type SettlementSortColumn,
  settlementsHref,
  settlementSortRule,
  settlementTabHref,
  shopStatementsHref,
  toSettlementParams,
} from './format';
import { selectActiveHolds, type SettlementHoldRow } from './hold-queries';
import {
  countOpenDisputes,
  type OutstandingPenaltyRow,
  selectOutstandingPenalties,
  selectSettlements,
} from './queries';
import { StatusBadge } from './status-badge';
import { NAME_CELL, TableBox } from '../table-box';

export const metadata: Metadata = { title: '정산' };

type SearchParams = Promise<{
  status?: SearchValue;
  sort?: SearchValue;
  q?: SearchValue;
  from?: SearchValue;
  to?: SearchValue;
  region?: SearchValue;
  page?: SearchValue;
  holdsPage?: SearchValue;
}>;

/** 검색 칸과 거르기 줄을 한 번에 보내는 폼 */
const FILTER_FORM = 'settlement-filter';

// 운영자 화면 폭(왼쪽 메뉴를 뺀 1,000px 안팎)에 정산 한 줄이 가로 스크롤 없이 들어가게 칸 여백을 좁게 둔다
const HEAD_CELL = 'px-3 py-3 font-medium';
const CELL = 'px-3 py-3';

// 운영자 정산 관리 (A-105, W20 ④). 주소: /admin/settlements?status=pending|requested|paid|failed|all&sort=열_순서&q=샵 이름&from=&to=(지급일)&region=시·군·구 코드&page=&holdsPage=
// 목요일 묶기(W20 ③)가 만든 정산 묶음(샵 하나 × 지급일 하나)을 본다. 줄을 한 번 누르면 선택, 두 번 누르거나 Enter·[상세]로
// 정산서 한 장이 열린다(#360 1번). 지급 요청은 PG 지급대행 계약 뒤에 연다(투리는 돈을 직접 보내지 않는다, X-206).
// 정산 목록과 위 '정산 보류' 칸은 20건씩 쪽을 따로 넘긴다(page·holdsPage). 탭·검색·거르기·정렬을 바꾸면 정산 목록만 1쪽으로 간다(#1010, #1075)
export default function AdminSettlementsPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <main className="flex flex-1 flex-col gap-4 p-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-xl font-bold">정산</h1>
        <p className="text-sm text-muted-foreground">
          매주 목요일(공휴일이면 다음 영업일) 새벽에 샵마다 정산서가 한 장씩 만들어져요. 지급 요청은
          PG 지급대행 계약 뒤에 열려요.
        </p>
      </div>
      <Suspense fallback={<ListSkeleton />}>
        <Overview searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function Overview({ searchParams }: { searchParams: SearchParams }) {
  const admin = await ensureAdminPage();
  const raw = await searchParams;
  const asked = toSettlementParams({
    status: firstParam(raw.status),
    sort: firstParam(raw.sort),
    q: firstParam(raw.q),
    from: firstParam(raw.from),
    to: firstParam(raw.to),
    region: firstParam(raw.region),
    page: firstParam(raw.page),
    holdsPage: firstParam(raw.holdsPage),
  });
  const { filter, query, from, to, region } = asked;
  await recordAdminAccess(admin.userId, {
    action: 'search',
    targetType: 'list',
    path: settlementsHref({ ...asked, query: '' }),
    query,
  });
  const db = getDb();
  const rule = settlementSortRule(filter);
  const sort = toListSort(asked.sort, rule);
  const [{ rows, total, page, pageCount }, penalties, openDisputes, holds, regions] =
    await Promise.all([
      selectSettlements(db, { ...asked, sort }),
      selectOutstandingPenalties(db),
      countOpenDisputes(db),
      selectActiveHolds(db, asked.holdsPage),
      selectShopRegions(db),
    ]);
  // 주소의 쪽이 너무 크면 마지막 쪽을 보여 주므로, 링크에는 실제로 보여 준 쪽을 적는다
  const params = { ...asked, page, holdsPage: holds.page };
  const filtered = hasSettlementFilter(params);
  const head = (column: SettlementSortColumn, label: string, className?: string) => (
    <SortableHead
      label={label}
      column={column}
      rule={rule}
      sort={sort}
      href={(value) => settlementsHref({ ...params, sort: value, page: 1 })}
      className={cn(HEAD_CELL, className)}
    />
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-4 md:grid-cols-2">
        <OutstandingPenalties rows={penalties} />
        <Card id={SETTLEMENT_HOLDS_ANCHOR} className="scroll-mt-4">
          <CardHeader>
            <CardTitle>정산 보류</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-2 text-sm">
            <p>
              확인 중인 이의제기 <span className="font-medium">{openDisputes}건</span>. 그 거래는
              결론을 기록할 때까지 정산서에 들어가지 않아요.
            </p>
            <Link href="/admin/disputes" className="w-fit text-primary hover:underline">
              이의제기 보기
            </Link>
            <ActiveHolds
              holds={holds}
              href={(value) =>
                `${settlementsHref({ ...params, holdsPage: value })}#${SETTLEMENT_HOLDS_ANCHOR}`
              }
            />
          </CardContent>
        </Card>
      </div>

      <div
        id={SETTLEMENT_LIST_ANCHOR}
        className="flex scroll-mt-4 flex-wrap items-center justify-between gap-3"
      >
        <nav aria-label="정산 상태" className="flex gap-2">
          {SETTLEMENT_FILTERS.map((value) => (
            <Link
              key={value}
              href={settlementTabHref(params, value)}
              aria-current={value === filter ? 'page' : undefined}
              className={chipClass(value === filter)}
            >
              {SETTLEMENT_FILTER_LABELS[value]}
            </Link>
          ))}
        </nav>
        <SearchField
          formId={FILTER_FORM}
          query={query}
          label="샵 이름으로 찾기"
          placeholder="샵 이름"
        />
      </div>
      <FilterForm
        id={FILTER_FORM}
        action="/admin/settlements"
        hidden={keptSettlementValues(params)}
        clearHref={filtered ? clearedSettlementsHref(params) : null}
      >
        <DateRangeFields range={{ from, to }} startLabel="지급일 시작" endLabel="지급일 끝" />
        <RegionField regions={regions} value={region} />
      </FilterForm>

      <p className="text-sm text-muted-foreground">
        {query || filtered ? '찾은 ' : '모두 '}
        <span className="font-medium text-foreground">{total.toLocaleString('ko-KR')}건</span>
      </p>
      {rows.length === 0 ? (
        <EmptyState
          title={
            // 검색이나 거르기로 걸러서 없는 것이면, 지급 전인 정산이 하나도 없다고 읽히지 않게 한다
            filter === 'pending' && !query && !filtered
              ? '지급 전인 정산이 없어요'
              : '맞는 정산이 없어요'
          }
          description="결제 수수료율이 정해지기 전(PG 계약 전)에는 목요일에 정산서를 만들지 않아요."
          className="rounded-xl bg-card"
        />
      ) : (
        <TableBox>
          <table className="w-full text-sm">
            <thead className="text-left text-muted-foreground">
              <tr className="border-b">
                {head('payout', '지급일')}
                {head('shop', '샵')}
                <th className={HEAD_CELL}>기간</th>
                <th className={cn(HEAD_CELL, 'text-right')}>건수</th>
                {head('base', '기준 금액', 'justify-end')}
                <th className={cn(HEAD_CELL, 'text-right')}>수수료</th>
                <th className={cn(HEAD_CELL, 'text-right')}>뗀 패널티</th>
                {head('amount', '실지급액', 'justify-end')}
                <th className={HEAD_CELL}>상태</th>
                <th className={HEAD_CELL}>
                  <span className="sr-only">상세</span>
                </th>
              </tr>
            </thead>
            <SelectableRows>
              {rows.map((row) => {
                const href = `/admin/settlements/${row.settlementId}`;
                return (
                  <SelectableRow key={row.settlementId} id={row.settlementId} href={href}>
                    <td className={cn(CELL, 'whitespace-nowrap')}>{row.payoutDate}</td>
                    <td className={cn(CELL, 'font-medium', NAME_CELL)}>{row.shopName}</td>
                    <td className={cn(CELL, 'text-muted-foreground')}>
                      <span className="whitespace-nowrap">{row.periodStart} ~</span>{' '}
                      <span className="whitespace-nowrap">{row.payoutDate}</span>
                    </td>
                    <td className={cn(CELL, 'text-right')}>{row.itemCount}</td>
                    <td className={cn(CELL, 'text-right whitespace-nowrap')}>
                      {formatWon(row.baseAmount)}
                    </td>
                    <td className={cn(CELL, 'text-right whitespace-nowrap')}>
                      {formatWon(row.feeAmount)}
                    </td>
                    <td className={cn(CELL, 'text-right whitespace-nowrap')}>
                      {formatWon(row.penaltyDeducted)}
                    </td>
                    <td className={cn(CELL, 'text-right font-medium whitespace-nowrap')}>
                      {formatWon(row.payoutAmount)}
                    </td>
                    <td className={CELL}>
                      <StatusBadge status={row.status} />
                    </td>
                    <td className={cn(CELL, 'text-right')}>
                      <DetailLink href={href} label={`${row.shopName} ${row.payoutDate} 정산서`} />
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
        href={(value) => `${settlementsHref({ ...params, page: value })}#${SETTLEMENT_LIST_ANCHOR}`}
      />
    </div>
  );
}

/** 미수 패널티(원장님 귀책 취소 패널티 중 아직 다 걷지 못한 것). 다음 정산에서 떼고, 미수가 있어도 이용 제한은 없다 */
/** 운영자 정산 보류(#373 ②) 중인 거래·샵. 풀 때까지 목요일 정산에 들어가지 않는다. 풀기는 그 예약·샵 정산 화면에서 한다 */
function ActiveHolds({
  holds,
  href,
}: {
  holds: PageResult<SettlementHoldRow>;
  href: (page: number) => string;
}) {
  return (
    <div className="flex flex-col gap-2 border-t pt-2">
      <p>
        운영자 보류 <span className="font-medium">{holds.total.toLocaleString('ko-KR')}건</span>. 풀
        때까지 정산서에 들어가지 않아요.
      </p>
      {holds.rows.length > 0 ? (
        <ul className="flex flex-col gap-1">
          {holds.rows.map((hold) => (
            <li key={hold.holdId} className="flex flex-wrap gap-x-2">
              <Link
                href={
                  hold.reservationId
                    ? `/admin/reservations/${hold.reservationId}`
                    : `/admin/settlements/shops/${hold.shopId}`
                }
                className="font-medium hover:underline"
              >
                {hold.reservationId ? hold.reservationCode : '샵 전체'}
              </Link>
              <span>{hold.shopName}</span>
              <span className="break-all text-muted-foreground">
                {formatKstDateTime(hold.heldAt)} · {hold.reason}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      <Pagination page={holds.page} pageCount={holds.pageCount} href={href} />
    </div>
  );
}

function OutstandingPenalties({ rows }: { rows: OutstandingPenaltyRow[] }) {
  const total = rows.reduce((sum, row) => sum + row.remaining, 0);
  return (
    <Card>
      <CardHeader>
        <CardTitle>미수 패널티</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-2 text-sm">
        {rows.length === 0 ? (
          <p className="text-muted-foreground">아직 다 걷지 못한 패널티가 없어요.</p>
        ) : (
          <>
            <p>
              {rows.length}개 샵, 모두 <span className="font-medium">{formatWon(total)}</span>. 다음
              정산에서 오래된 것부터 떼요.
            </p>
            <ul className="flex flex-col gap-1">
              {rows.map((row) => (
                <li key={row.shopId} className="flex justify-between gap-3">
                  <Link href={shopStatementsHref(row.shopId)} className="hover:underline">
                    {row.shopName}
                  </Link>
                  <span className="whitespace-nowrap text-muted-foreground">
                    {row.count}건 · {formatWon(row.remaining)}
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
      </CardContent>
    </Card>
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
      <Skeleton className="h-32 w-full rounded-xl" />
      <Skeleton className="h-64 w-full rounded-xl" />
    </div>
  );
}
