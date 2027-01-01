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
import {
  getSlotStatus,
  isSlotOnHold,
  SLOT_STATUS_LABELS,
} from '@/features/slot-status/slot-status';
import { formatWon } from '@/lib/format';
import { getRequestNow } from '@/lib/request-time';
import { firstParam, type SearchValue } from '@/lib/search-params';
import { formatEndTime, formatKst, formatKstDateTime } from '@/lib/time';
import { cn } from '@/lib/utils';
import { recordAdminAccess } from '@/server/admin/access-log';
import { ensureAdminPage } from '@/server/auth';

import { selectShopRegions } from '../filter-condition';
import { DateRangeFields, FilterForm, RegionField, SelectField } from '../filter-form';
import { type SortRule, toListSort } from '../list-sort';
import { labelReservation } from '../lookup';
import { SearchField } from '../search-form';
import { SortableHead } from '../sortable-head';
import {
  canForceCloseSlot,
  canForceCloseWindow,
  clearedLookupHref,
  hasLookupFilter,
  keptLookupValues,
  HOLDING_BADGE,
  LOOKUP_TABS,
  type LookupParams,
  type LookupTab,
  lookupHref,
  PERIOD_BASES,
  PERIOD_BASIS_LABELS,
  RESERVATION_FILTER_LABELS,
  RESERVATION_FILTERS,
  RESERVATION_SORT,
  reservationBadge,
  REVIEW_BADGE,
  SLOT_FILTERS,
  SLOT_SORT,
  SLOT_STATUS_BADGES,
  type SlotFilter,
  slotDetailHref,
  toLookupParams,
  toReservationFilter,
  toSlotFilter,
  toWindowFilter,
  WINDOW_FILTER_LABELS,
  WINDOW_FILTERS,
  WINDOW_SORT,
  WINDOW_STATE_BADGES,
  WINDOW_STATE_LABELS,
  windowDetailHref,
} from './format';
import { SlotControlAction } from '../shops/slot-control-actions';
import { selectReservations, selectSlots } from './queries';
import { selectAdminWindows } from './window-queries';

export const metadata: Metadata = { title: '매물·예약' };

type SearchParams = Promise<{
  tab?: SearchValue;
  status?: SearchValue;
  q?: SearchValue;
  sort?: SearchValue;
  by?: SearchValue;
  from?: SearchValue;
  to?: SearchValue;
  region?: SearchValue;
  page?: SearchValue;
}>;

const TAB_LABELS: Record<LookupTab, string> = {
  reservations: '예약',
  slots: '매물',
  windows: '시간대 매물',
};
const SEARCH_HINTS: Record<LookupTab, string> = {
  reservations: '예약번호, 샵 이름, 메뉴, 예약자·고객 이름, 닉네임',
  slots: '샵 이름, 메뉴',
  windows: '샵 이름, 담긴 서비스',
};

/** 검색 칸과 거르기 줄을 한 번에 보내는 폼 */
const FILTER_FORM = 'lookup-filter';

// 운영자 화면 폭(왼쪽 메뉴를 뺀 1,000px 안팎)에 예약 한 줄이 가로 스크롤 없이 들어가게 칸 여백을 좁게 둔다
const HEAD_CELL = 'px-3 py-3 font-medium';
const CELL = 'px-3 py-3';

const slotFilterLabel = (filter: SlotFilter) =>
  filter === 'all' ? '전체' : SLOT_STATUS_LABELS[filter];

// 매물·예약 조회 (A-103, 조회만). 주소: /admin/reservations?tab=reservations|slots|windows&status=...&q=검색어&sort=열_순서
// &by=booked|service&from=&to=(기간)&region=시·군·구 코드&page=2
// 세 목록 모두 한 쪽에 20건씩 번호 쪽으로 끝까지 본다. 탭·상태·검색·거르기·정렬을 바꾸면 1쪽부터 본다(#1010)
// 상태 아래 거르기 줄에서 기간과 지역을 섞어 고르고, 표 제목을 눌러 정렬한다(#1075, 12/27)
// 예약 목록은 줄을 한 번 누르면 선택, 두 번 누르거나 Enter·[상세]로 상세가 열린다(#360 1번)
// 매물 목록도 같다. 메뉴 이름을 눌러도 매물 상세가 열린다(11/19 운영자 화면 피드백). 샵 이름은 샵 화면으로 간다
// 시간대 매물 목록(#567)은 시간대마다 시간·서비스 수·예약된 칸·상태를 보고, 샵 상세와 같은 강제 마감을 한다
export default function AdminReservationsPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <main className="flex flex-1 flex-col gap-4 p-6">
      <h1 className="text-xl font-bold">매물·예약</h1>
      <Suspense fallback={<ListSkeleton />}>
        <Lookup searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function Lookup({ searchParams }: { searchParams: SearchParams }) {
  const admin = await ensureAdminPage();
  const raw = await searchParams;
  const params = toLookupParams({
    tab: firstParam(raw.tab),
    status: firstParam(raw.status),
    q: firstParam(raw.q),
    sort: firstParam(raw.sort),
    by: firstParam(raw.by),
    from: firstParam(raw.from),
    to: firstParam(raw.to),
    region: firstParam(raw.region),
    page: firstParam(raw.page),
  });
  const { tab, query } = params;
  await recordAdminAccess(admin.userId, {
    action: 'search',
    targetType: 'list',
    path: lookupHref({ ...params, query: '' }),
    query,
  });

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="조회 종류" className="flex gap-2">
          {LOOKUP_TABS.map((value) => (
            <Link
              key={value}
              href={lookupHref({ tab: value })}
              aria-current={value === tab ? 'page' : undefined}
              className={chipClass(value === tab)}
            >
              {TAB_LABELS[value]}
            </Link>
          ))}
        </nav>
        <SearchField
          formId={FILTER_FORM}
          query={query}
          label="매물·예약 검색"
          placeholder={SEARCH_HINTS[tab]}
        />
      </div>
      <StatusChips params={params} />
      <LookupFilters params={params} />
      {tab === 'reservations' ? (
        <ReservationList params={params} />
      ) : tab === 'slots' ? (
        <SlotList params={params} />
      ) : (
        <WindowList params={params} />
      )}
    </div>
  );
}

function chipClass(active: boolean) {
  return cn(
    'rounded-full px-3 py-1 text-sm ring-1 ring-foreground/10',
    active ? 'bg-primary text-primary-foreground' : 'bg-card hover:bg-muted',
  );
}

type ListProps = { params: LookupParams };

/** 탭마다 고를 수 있는 상태(주소 값과 이름) */
const STATUS_CHIPS: Record<
  LookupTab,
  { label: string; statuses: [value: string, name: string][] }
> = {
  reservations: {
    label: '예약 상태',
    statuses: RESERVATION_FILTERS.map((value) => [value, RESERVATION_FILTER_LABELS[value]]),
  },
  slots: {
    label: '매물 상태',
    statuses: SLOT_FILTERS.map((value) => [value, slotFilterLabel(value)]),
  },
  windows: {
    label: '시간대 매물 상태',
    statuses: WINDOW_FILTERS.map((value) => [value, WINDOW_FILTER_LABELS[value]]),
  },
};

function StatusChips({ params }: ListProps) {
  const { label, statuses } = STATUS_CHIPS[params.tab];
  return (
    <nav aria-label={label} className="flex flex-wrap gap-2">
      {statuses.map(([value, name]) => (
        <Link
          key={value}
          href={lookupHref({ ...params, status: value, page: 1 })}
          aria-current={value === params.status ? 'page' : undefined}
          className={chipClass(value === params.status)}
        >
          {name}
        </Link>
      ))}
    </nav>
  );
}

/** 거르기 줄(#1075): 기간과 지역. 예약 목록은 기간을 예약한 날과 서비스 날 중 무엇으로 볼지도 고른다 */
async function LookupFilters({ params }: ListProps) {
  const { tab, by, from, to, region } = params;
  const regions = await selectShopRegions(getDb());
  return (
    <FilterForm
      id={FILTER_FORM}
      action="/admin/reservations"
      hidden={keptLookupValues(params)}
      clearHref={hasLookupFilter(params) ? clearedLookupHref(params) : null}
    >
      {tab === 'reservations' ? (
        <SelectField label="기간 기준" name="by" value={by}>
          {PERIOD_BASES.map((value) => (
            <option key={value} value={value}>
              {PERIOD_BASIS_LABELS[value]}
            </option>
          ))}
        </SelectField>
      ) : null}
      <DateRangeFields
        range={{ from, to }}
        startLabel={tab === 'reservations' ? '기간 시작' : '서비스 날 시작'}
        endLabel={tab === 'reservations' ? '기간 끝' : '서비스 날 끝'}
      />
      <RegionField regions={regions} value={region} />
    </FilterForm>
  );
}

/** 이 목록에서 눌러서 정렬하는 표 제목을 그린다 */
function sortHeads<Column extends string>(params: LookupParams, rule: SortRule<Column>) {
  const sort = toListSort(params.sort, rule);
  return function head(column: Column, label: string) {
    return (
      <SortableHead
        label={label}
        column={column}
        rule={rule}
        sort={sort}
        href={(value) => lookupHref({ ...params, sort: value, page: 1 })}
        className={HEAD_CELL}
      />
    );
  };
}

async function ReservationList({ params }: ListProps) {
  const { rows, total, page, pageCount } = await selectReservations(getDb(), {
    ...params,
    filter: toReservationFilter(params.status),
    sort: toListSort(params.sort, RESERVATION_SORT),
  });
  const head = sortHeads(params, RESERVATION_SORT);
  return (
    <>
      <TotalCount total={total} />
      {rows.length === 0 ? (
        <EmptyState title="맞는 예약이 없어요" className="rounded-xl bg-card" />
      ) : (
        <div className="overflow-x-auto rounded-xl bg-card ring-1 ring-foreground/10">
          {/* 최소 폭을 두지 않아 샵·메뉴·고객 칸이 줄바꿈되며 화면 폭에 맞춘다. 아주 좁을 때만 가로로 밀린다 */}
          <table className="w-full text-sm">
            <thead className="text-left text-muted-foreground">
              <tr className="border-b">
                {head('booked', '예약한 시각')}
                <th className={HEAD_CELL}>예약번호</th>
                {head('shop', '샵')}
                <th className={HEAD_CELL}>메뉴</th>
                {head('customer', '고객')}
                {head('start', '일시')}
                {head('amount', '결제액')}
                <th className={HEAD_CELL}>상태</th>
                <th className={HEAD_CELL}>
                  <span className="sr-only">상세</span>
                </th>
              </tr>
            </thead>
            <SelectableRows>
              {rows.map((row) => {
                const href = `/admin/reservations/${row.reservationId}`;
                return (
                  <SelectableRow key={row.reservationId} id={row.reservationId} href={href}>
                    <td className={cn(CELL, 'whitespace-nowrap')}>
                      {formatKstDateTime(row.bookedAt)}
                    </td>
                    <td className={cn(CELL, 'font-medium whitespace-nowrap')}>
                      {formatReservationCode(row.code)}
                    </td>
                    <td className={CELL}>{row.shopName}</td>
                    <td className={CELL}>{row.menuName}</td>
                    <td className={CELL}>
                      {row.bookerName}
                      <span className="block text-xs text-muted-foreground">
                        {row.customerNickname}
                      </span>
                    </td>
                    <td className={cn(CELL, 'whitespace-nowrap')}>{formatKst(row.startAt)}</td>
                    <td className={cn(CELL, 'whitespace-nowrap')}>{formatWon(row.amount)}</td>
                    <td className={CELL}>
                      {/* "이용 완료"와 "확인 필요"가 같이 붙으면 옆으로 넓어지지 않고 아래로 내린다 */}
                      <div className="flex flex-wrap items-center gap-1">
                        <Badge variant={reservationBadge(row.status, row.visitResult)}>
                          {labelReservation(row.status, row.visitResult)}
                        </Badge>
                        {row.needsReview ? <Badge variant={REVIEW_BADGE}>확인 필요</Badge> : null}
                      </div>
                    </td>
                    <td className={cn(CELL, 'text-right')}>
                      <DetailLink
                        href={href}
                        label={`예약 ${formatReservationCode(row.code)} 상세`}
                      />
                    </td>
                  </SelectableRow>
                );
              })}
            </SelectableRows>
          </table>
        </div>
      )}
      <Pagination
        page={page}
        pageCount={pageCount}
        href={(value) => lookupHref({ ...params, page: value })}
      />
    </>
  );
}

async function SlotList({ params }: ListProps) {
  const now = await getRequestNow();
  const { rows, total, page, pageCount } = await selectSlots(getDb(), {
    ...params,
    filter: toSlotFilter(params.status),
    sort: toListSort(params.sort, SLOT_SORT),
    now,
  });
  const head = sortHeads(params, SLOT_SORT);
  return (
    <>
      <TotalCount total={total} />
      {rows.length === 0 ? (
        <EmptyState title="맞는 매물이 없어요" className="rounded-xl bg-card" />
      ) : (
        <div className="overflow-x-auto rounded-xl bg-card ring-1 ring-foreground/10">
          <table className="w-full min-w-[62rem] text-sm">
            <thead className="text-left text-muted-foreground">
              <tr className="border-b">
                {head('shop', '샵')}
                <th className={HEAD_CELL}>메뉴</th>
                {head('start', '일시')}
                {head('list', '정가')}
                {head('discount', '할인')}
                {head('sale', '판매가')}
                <th className={HEAD_CELL}>상태</th>
                <th className={HEAD_CELL}>
                  <span className="sr-only">관리</span>
                </th>
              </tr>
            </thead>
            <SelectableRows>
              {rows.map((row) => {
                const href = slotDetailHref(row.slotId);
                return (
                  <SelectableRow key={row.slotId} id={row.slotId} href={href}>
                    <td className={cn(CELL, 'font-medium')}>
                      <Link href={`/admin/shops/${row.shopId}`} className="hover:underline">
                        {row.shopName}
                      </Link>
                    </td>
                    <td className={CELL}>
                      <Link href={href} className="hover:underline">
                        {row.menuName}
                      </Link>
                      {row.newCustomerOnly ? (
                        <span className="ml-1 text-xs text-muted-foreground">신규 고객 전용</span>
                      ) : null}
                    </td>
                    <td className={cn(CELL, 'whitespace-nowrap')}>{formatKst(row.startAt)}</td>
                    <td className={cn(CELL, 'whitespace-nowrap')}>{formatWon(row.listPrice)}</td>
                    <td className={CELL}>{row.discountRate}%</td>
                    <td className={cn(CELL, 'whitespace-nowrap')}>{formatWon(row.salePrice)}</td>
                    <td className={CELL}>
                      <div className="flex items-center gap-1">
                        <Badge variant={SLOT_STATUS_BADGES[getSlotStatus(row, now)]}>
                          {SLOT_STATUS_LABELS[getSlotStatus(row, now)]}
                        </Badge>
                        {isSlotOnHold(row, now) ? (
                          <Badge variant={HOLDING_BADGE}>결제 중</Badge>
                        ) : null}
                      </div>
                    </td>
                    <td className={cn(CELL, 'text-right')}>
                      <div className="flex items-center justify-end gap-2">
                        {/* 판매 전이고 결제 중이 아니면 운영자가 강제 마감한다(#373 ④). 막는 것은 서버가 다시 본다 */}
                        {canForceCloseSlot(row, now) ? (
                          <SlotControlAction
                            target={{ kind: 'close_slot', slotId: row.slotId }}
                            size="sm"
                          />
                        ) : null}
                        <DetailLink
                          href={href}
                          label={`${row.shopName} ${row.menuName} 매물 상세`}
                        />
                      </div>
                    </td>
                  </SelectableRow>
                );
              })}
            </SelectableRows>
          </table>
        </div>
      )}
      <Pagination
        page={page}
        pageCount={pageCount}
        href={(value) => lookupHref({ ...params, page: value })}
      />
    </>
  );
}

/** 시간대 매물 목록(#567). 줄을 두 번 누르거나 Enter·[상세]로 시간대 매물 상세가 열리고, 샵 이름은 샵 화면으로 간다 */
async function WindowList({ params }: ListProps) {
  const now = await getRequestNow();
  const { rows, total, page, pageCount } = await selectAdminWindows(getDb(), {
    ...params,
    filter: toWindowFilter(params.status),
    sort: toListSort(params.sort, WINDOW_SORT),
    now,
  });
  const head = sortHeads(params, WINDOW_SORT);
  return (
    <>
      <TotalCount total={total} />
      {rows.length === 0 ? (
        <EmptyState title="맞는 시간대 매물이 없어요" className="rounded-xl bg-card" />
      ) : (
        <div className="overflow-x-auto rounded-xl bg-card ring-1 ring-foreground/10">
          <table className="w-full min-w-[52rem] text-sm">
            <thead className="text-left text-muted-foreground">
              <tr className="border-b">
                {head('shop', '샵')}
                {head('start', '시간')}
                <th className={HEAD_CELL}>서비스</th>
                <th className={HEAD_CELL}>예약된 칸</th>
                <th className={HEAD_CELL}>상태</th>
                <th className={HEAD_CELL}>
                  <span className="sr-only">관리</span>
                </th>
              </tr>
            </thead>
            <SelectableRows>
              {rows.map((row) => {
                const href = windowDetailHref(row.windowId);
                return (
                  <SelectableRow key={row.windowId} id={row.windowId} href={href}>
                    <td className={cn(CELL, 'font-medium')}>
                      <Link href={`/admin/shops/${row.shopId}`} className="hover:underline">
                        {row.shopName}
                      </Link>
                    </td>
                    <td className={cn(CELL, 'whitespace-nowrap')}>
                      <Link href={href} className="hover:underline">
                        {formatKst(row.startAt)}~{formatEndTime(row.startAt, row.endAt)}
                      </Link>
                    </td>
                    <td className={CELL}>{row.menuCount}개</td>
                    <td className={cn(CELL, 'whitespace-nowrap')}>
                      {row.bookedCount}칸
                      {row.holdingCount > 0 ? (
                        <span className="ml-1 text-xs text-muted-foreground">
                          결제 중 {row.holdingCount}칸
                        </span>
                      ) : null}
                    </td>
                    <td className={CELL}>
                      <Badge variant={WINDOW_STATE_BADGES[row.state]}>
                        {WINDOW_STATE_LABELS[row.state]}
                      </Badge>
                    </td>
                    <td className={cn(CELL, 'text-right')}>
                      <div className="flex items-center justify-end gap-2">
                        {/* 마감하지 않았고 끝나지 않은 시간대는 운영자가 강제 마감한다(#373 ④). 막는 것은 서버가 다시 본다 */}
                        {canForceCloseWindow(row.state) ? (
                          <SlotControlAction
                            target={{ kind: 'close_window', windowId: row.windowId }}
                            size="sm"
                          />
                        ) : null}
                        <DetailLink
                          href={href}
                          label={`${row.shopName} ${formatKst(row.startAt)} 시간대 매물 상세`}
                        />
                      </div>
                    </td>
                  </SelectableRow>
                );
              })}
            </SelectableRows>
          </table>
        </div>
      )}
      <Pagination
        page={page}
        pageCount={pageCount}
        href={(value) => lookupHref({ ...params, page: value })}
      />
    </>
  );
}

/** 고른 상태·검색·거르기에 맞는 전체 수 */
function TotalCount({ total }: { total: number }) {
  return (
    <p className="text-sm text-muted-foreground">
      모두 <span className="font-medium text-foreground">{total.toLocaleString('ko-KR')}건</span>
    </p>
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
