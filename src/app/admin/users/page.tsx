import { Suspense } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';

import { Badge } from '@/components/ui/badge';
import { Pagination } from '@/components/ui/pagination';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState } from '@/components/ui/state';
import { getDb } from '@/db';
import { maskPhone } from '@/lib/phone';
import { firstParam, type SearchValue } from '@/lib/search-params';
import { formatKstDateTime } from '@/lib/time';
import { cn } from '@/lib/utils';
import { recordAdminAccess } from '@/server/admin/access-log';
import { ensureAdminPage } from '@/server/auth';
import { SHOP_STATUS_LABELS } from '@/server/shops/status';

import { selectShopRegions } from '../filter-condition';
import { DateRangeFields, FilterForm, RegionField, SelectField } from '../filter-form';
import { type SortRule, toListSort } from '../list-sort';
import { SearchField } from '../search-form';
import { StatusBadge } from '../shops/status-badge';
import { SortableHead } from '../sortable-head';
import {
  ACCOUNT_FILTERS,
  ACCOUNT_LABELS,
  clearedUsersHref,
  CUSTOMER_SORT,
  hasUserFilter,
  keptUserValues,
  OWNER_SORT,
  SHOP_FILTERS,
  ownerDetailHref,
  toUserParams,
  USER_TABS,
  type UserListParams,
  type UserSearch,
  type UserTab,
  usersHref,
} from './format';
import { selectCustomers, selectOwners } from './queries';
import { UserCheckTable } from './user-check-table';
import { NAME_CELL, PERSON_CELL } from '../table-box';

export const metadata: Metadata = { title: '회원' };

type SearchParams = Promise<{
  tab?: SearchValue;
  q?: SearchValue;
  sort?: SearchValue;
  from?: SearchValue;
  to?: SearchValue;
  account?: SearchValue;
  shop?: SearchValue;
  region?: SearchValue;
  page?: SearchValue;
}>;
type ListProps = { params: UserListParams };

const TAB_LABELS: Record<UserTab, string> = { customers: '고객', owners: '원장님' };
const SEARCH_HINTS: Record<UserTab, string> = {
  customers: '이름, 닉네임, 이메일, 휴대폰 전체 번호',
  owners: '이름, 샵 이름, 이메일, 휴대폰 전체 번호',
};

/** 검색 칸과 거르기 줄을 한 번에 보내는 폼 */
const FILTER_FORM = 'user-filter';

const HEAD_CELL = 'px-3 py-3 font-medium';
const CELL = 'px-3 py-3';

// 회원 조회 (A-102). 주소: /admin/users?tab=customers|owners&q=검색어&sort=열_순서&from=&to=(가입한 날)&account=active|withdrawn
// &shop=입점 상태&region=시·군·구 코드(둘은 원장님만)&page=쪽. 고객 계정과 원장님 계정을 나눠서 보여준다
// 거르기 줄에서 조건을 섞어 고르고, 표 제목을 눌러 정렬한다(#1075, 12/28)
// 줄을 한 번 누르면 선택, 두 번 누르거나 줄 끝 [상세]를 누르면 그 회원의 상세(#360 1번, 11/15 nnoinn, #1075)
// 한 쪽에 20명씩 모두 볼 수 있고, 체크 칸으로 여러 명을 골라 같은 알림을 한 번에 보낸다(A-109 ③, user-check-table.tsx)
export default function AdminUsersPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <main className="flex flex-1 flex-col gap-4 p-6">
      <h1 className="text-xl font-bold">회원</h1>
      <Suspense fallback={<ListSkeleton />}>
        <UserList searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function UserList({ searchParams }: { searchParams: SearchParams }) {
  const admin = await ensureAdminPage();
  const raw = await searchParams;
  const params = toUserParams({
    tab: firstParam(raw.tab),
    q: firstParam(raw.q),
    sort: firstParam(raw.sort),
    from: firstParam(raw.from),
    to: firstParam(raw.to),
    account: firstParam(raw.account),
    shop: firstParam(raw.shop),
    region: firstParam(raw.region),
    page: firstParam(raw.page),
  });
  const { tab, query } = params;
  await recordAdminAccess(admin.userId, {
    action: 'search',
    targetType: 'list',
    path: usersHref({ ...params, query: '' }),
    query,
  });

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="계정 종류" className="flex gap-2">
          {USER_TABS.map((value) => (
            <Link
              key={value}
              href={usersHref({ tab: value })}
              aria-current={value === tab ? 'page' : undefined}
              className={cn(
                'rounded-full px-3 py-1 text-sm ring-1 ring-foreground/10',
                value === tab ? 'bg-primary text-primary-foreground' : 'bg-card hover:bg-muted',
              )}
            >
              {TAB_LABELS[value]}
            </Link>
          ))}
        </nav>
        <SearchField
          formId={FILTER_FORM}
          query={query}
          label="회원 검색"
          placeholder={SEARCH_HINTS[tab]}
        />
      </div>
      <UserFilters params={params} />
      {tab === 'customers' ? <CustomerList params={params} /> : <OwnerList params={params} />}
    </div>
  );
}

/** 거르기 줄(#1075): 가입한 날과 이용 상태. 원장님은 입점 상태와 샵의 지역도 고른다 */
async function UserFilters({ params }: ListProps) {
  const { tab, from, to, account, shop, region } = params;
  const regions = tab === 'owners' ? await selectShopRegions(getDb()) : [];
  return (
    <FilterForm
      id={FILTER_FORM}
      action="/admin/users"
      hidden={keptUserValues(params)}
      clearHref={hasUserFilter(params) ? clearedUsersHref(params) : null}
    >
      <DateRangeFields range={{ from, to }} startLabel="가입한 날 시작" endLabel="가입한 날 끝" />
      <SelectField label="이용 상태" name="account" value={account ?? ''}>
        <option value="">전체</option>
        {ACCOUNT_FILTERS.map((value) => (
          <option key={value} value={value}>
            {ACCOUNT_LABELS[value]}
          </option>
        ))}
      </SelectField>
      {tab === 'owners' ? (
        <>
          <SelectField label="입점 상태" name="shop" value={shop ?? ''}>
            <option value="">전체</option>
            {SHOP_FILTERS.map((value) => (
              <option key={value} value={value}>
                {SHOP_STATUS_LABELS[value]}
              </option>
            ))}
          </SelectField>
          <RegionField regions={regions} value={region} />
        </>
      ) : null}
    </FilterForm>
  );
}

/** 지금 목록의 검색어와 거르기. 머리 줄 '모두 고르기'에 그대로 넘긴다(정렬과 쪽은 누구를 고르는지와 상관없다) */
function searchOf({ query, from, to, account, shop, region }: UserListParams): UserSearch {
  return { query, from, to, account, shop, region };
}

/** 고른 사람을 지우는 때: 탭·검색어·거르기가 바뀌면 새 표가 된다. 정렬과 쪽만 바뀌면 고른 사람이 남는다 */
const picksKey = (params: UserListParams) => usersHref({ tab: params.tab, ...searchOf(params) });

/** 이 목록에서 눌러서 정렬하는 표 제목을 그린다 */
function sortHeads<Column extends string>(params: UserListParams, rule: SortRule<Column>) {
  const sort = toListSort(params.sort, rule);
  return function head(column: Column, label: string) {
    return (
      <SortableHead
        label={label}
        column={column}
        rule={rule}
        sort={sort}
        href={(value) => usersHref({ ...params, sort: value, page: 1 })}
        className={HEAD_CELL}
      />
    );
  };
}

/** 표 위의 모두 몇 명인지, 표, 표 아래 쪽 번호. 고객과 원장님 목록이 같이 쓴다 */
function ListFrame({
  params,
  result,
  children,
}: ListProps & {
  result: { total: number; page: number; pageCount: number };
  children: React.ReactNode;
}) {
  const { tab, query } = params;
  const narrowed = query !== '' || hasUserFilter(params);
  return (
    <>
      <p className="text-sm text-muted-foreground">
        {narrowed ? '찾은 ' : '모두 '}
        <span className="font-medium text-foreground">
          {result.total.toLocaleString('ko-KR')}명
        </span>
      </p>
      {result.total === 0 ? <NoUsers params={params} label={TAB_LABELS[tab]} /> : children}
      <Pagination
        page={result.page}
        pageCount={result.pageCount}
        href={(page) => usersHref({ ...params, page })}
      />
    </>
  );
}

async function CustomerList({ params }: ListProps) {
  const result = await selectCustomers(getDb(), {
    ...params,
    sort: toListSort(params.sort, CUSTOMER_SORT),
  });
  const head = sortHeads(params, CUSTOMER_SORT);
  return (
    <ListFrame params={params} result={result}>
      <UserCheckTable
        key={picksKey(params)}
        audience="customer"
        pickable={result.pickable}
        search={searchOf(params)}
        minWidth="min-w-[63rem]"
        head={
          <>
            {head('name', '이름')}
            <th className={HEAD_CELL}>닉네임</th>
            <th className={HEAD_CELL}>휴대폰</th>
            {head('joined', '가입')}
            {head('reservations', '예약')}
            {head('cancels', '취소')}
            {head('noShows', '노쇼')}
            <th className={HEAD_CELL}>상태</th>
          </>
        }
        rows={result.rows.map((row) => ({
          id: row.customerId,
          name: row.name,
          href: `/admin/users/customers/${row.customerId}`,
          checkable: row.withdrawnAt === null,
          cells: (
            <>
              <td className={cn(CELL, 'font-medium', PERSON_CELL)}>{row.name}</td>
              <td className={cn(CELL, PERSON_CELL)}>{row.nickname}</td>
              <td className={cn(CELL, 'whitespace-nowrap')}>{maskPhone(row.phone)}</td>
              <td className={cn(CELL, 'whitespace-nowrap')}>{formatKstDateTime(row.createdAt)}</td>
              <td className={CELL}>{row.reservationCount}</td>
              <td className={CELL}>{row.cancelCount}</td>
              <td className={cn(CELL, row.noShowCount > 0 && 'font-medium text-destructive')}>
                {row.noShowCount}
              </td>
              <td className={CELL}>
                <AccountBadge withdrawnAt={row.withdrawnAt} />
              </td>
            </>
          ),
        }))}
      />
    </ListFrame>
  );
}

async function OwnerList({ params }: ListProps) {
  const result = await selectOwners(getDb(), {
    ...params,
    sort: toListSort(params.sort, OWNER_SORT),
  });
  const head = sortHeads(params, OWNER_SORT);
  return (
    <ListFrame params={params} result={result}>
      <UserCheckTable
        key={picksKey(params)}
        audience="owner"
        pickable={result.pickable}
        search={searchOf(params)}
        minWidth="min-w-[55rem]"
        head={
          <>
            {head('name', '이름')}
            {head('shop', '샵')}
            <th className={HEAD_CELL}>입점</th>
            <th className={HEAD_CELL}>휴대폰</th>
            {head('slots', '매물')}
            {head('joined', '가입')}
            <th className={HEAD_CELL}>상태</th>
          </>
        }
        rows={result.rows.map((row) => ({
          id: row.ownerId,
          name: row.name,
          href: ownerDetailHref(row.ownerId),
          checkable: row.withdrawnAt === null,
          cells: (
            <>
              <td className={cn(CELL, 'font-medium', PERSON_CELL)}>{row.name}</td>
              <td className={cn(CELL, NAME_CELL)}>{row.shopName ?? '-'}</td>
              <td className={CELL}>
                {row.shopStatus ? <StatusBadge status={row.shopStatus} /> : '-'}
              </td>
              <td className={cn(CELL, 'whitespace-nowrap')}>{maskPhone(row.phone)}</td>
              <td className={CELL}>{row.slotCount}</td>
              <td className={cn(CELL, 'whitespace-nowrap')}>{formatKstDateTime(row.createdAt)}</td>
              <td className={CELL}>
                <AccountBadge withdrawnAt={row.withdrawnAt} />
              </td>
            </>
          ),
        }))}
      />
    </ListFrame>
  );
}

function NoUsers({ params, label }: ListProps & { label: string }) {
  const found = hasUserFilter(params)
    ? '고른 조건에 맞는 '
    : params.query
      ? `'${params.query}'에 맞는 `
      : '';
  return <EmptyState title={`${found}${label}이 없어요`} className="rounded-xl bg-card" />;
}

function AccountBadge({ withdrawnAt }: { withdrawnAt: Date | null }) {
  return withdrawnAt ? (
    <Badge variant="destructive">{ACCOUNT_LABELS.withdrawn}</Badge>
  ) : (
    <Badge variant="secondary">{ACCOUNT_LABELS.active}</Badge>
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
