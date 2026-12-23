import { Suspense } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Pagination } from '@/components/ui/pagination';
import { Skeleton } from '@/components/ui/skeleton';
import { SortSelect } from '@/components/ui/sort-select';
import { EmptyState } from '@/components/ui/state';
import { getDb } from '@/db';
import { maskPhone } from '@/lib/phone';
import { firstParam, type SearchValue } from '@/lib/search-params';
import { formatKstDateTime } from '@/lib/time';
import { cn } from '@/lib/utils';
import { recordAdminAccess } from '@/server/admin/access-log';
import { ensureAdminPage } from '@/server/auth';

import { toSearchQuery } from '../lookup';
import { StatusBadge } from '../shops/status-badge';
import {
  toUserSort,
  toUserTab,
  USER_SORT_LABELS,
  USER_SORTS,
  USER_TABS,
  type UserSort,
  type UserTab,
  usersHref,
} from './format';
import { selectCustomers, selectOwners } from './queries';
import { UserCheckTable } from './user-check-table';

export const metadata: Metadata = { title: '회원' };

type SearchParams = Promise<{
  tab?: SearchValue;
  q?: SearchValue;
  sort?: SearchValue;
  page?: SearchValue;
}>;
/** 목록이 읽는 주소 값 */
type ListInput = { query: string; sort: UserSort; page: number };

const TAB_LABELS: Record<UserTab, string> = { customers: '고객', owners: '원장님' };
const SEARCH_HINTS: Record<UserTab, string> = {
  customers: '이름, 닉네임, 이메일, 휴대폰 전체 번호',
  owners: '이름, 샵 이름, 이메일, 휴대폰 전체 번호',
};

const CELL = 'px-3 py-3';

// 회원 조회 (A-102). 주소: /admin/users?tab=customers|owners&q=검색어&sort=정렬&page=쪽. 고객 계정과 원장님 계정을 나눠서 보여준다
// 줄을 한 번 누르면 선택, 두 번 누르거나 줄 끝 [상세]를 누르면 상세(#360 1번, 11/15 nnoinn). 원장님 상세는 그 샵의 입점 심사 상세다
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
  const params = await searchParams;
  const tab = toUserTab(firstParam(params.tab));
  const query = toSearchQuery(firstParam(params.q));
  const sort = toUserSort(firstParam(params.sort));
  const page = Number(firstParam(params.page) ?? '1');
  await recordAdminAccess(admin.userId, {
    action: 'search',
    targetType: 'list',
    path: usersHref({ tab, page }),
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
        <form action="/admin/users" className="flex w-full max-w-md gap-2">
          <input type="hidden" name="tab" value={tab} />
          {sort !== 'latest' ? <input type="hidden" name="sort" value={sort} /> : null}
          <Input
            name="q"
            defaultValue={query}
            maxLength={50}
            placeholder={SEARCH_HINTS[tab]}
            aria-label="회원 검색"
          />
          <Button type="submit" variant="outline">
            검색
          </Button>
        </form>
      </div>
      {tab === 'customers' ? (
        <CustomerList query={query} sort={sort} page={page} />
      ) : (
        <OwnerList query={query} sort={sort} page={page} />
      )}
    </div>
  );
}

/** 표 위의 모두 몇 명인지와 정렬, 표, 표 아래 쪽 번호. 고객과 원장님 목록이 같이 쓴다 */
function ListFrame({
  tab,
  query,
  sort,
  result,
  children,
}: {
  tab: UserTab;
  query: string;
  sort: UserSort;
  result: { total: number; page: number; pageCount: number };
  children: React.ReactNode;
}) {
  return (
    <>
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          {query ? '찾은 ' : '모두 '}
          <span className="font-medium text-foreground">
            {result.total.toLocaleString('ko-KR')}명
          </span>
        </p>
        <SortSelect
          value={sort}
          options={USER_SORTS.map((value) => ({
            value,
            label: USER_SORT_LABELS[value],
            href: usersHref({ tab, query, sort: value }),
          }))}
        />
      </div>
      {result.total === 0 ? <NoUsers query={query} label={TAB_LABELS[tab]} /> : children}
      <Pagination
        page={result.page}
        pageCount={result.pageCount}
        href={(page) => usersHref({ tab, query, sort, page })}
      />
    </>
  );
}

async function CustomerList({ query, sort, page }: ListInput) {
  const result = await selectCustomers(getDb(), query, sort, page);
  return (
    <ListFrame tab="customers" query={query} sort={sort} result={result}>
      <UserCheckTable
        key={`customers:${query}`}
        audience="customer"
        pickable={result.pickable}
        query={query}
        minWidth="min-w-[63rem]"
        headers={['이름', '닉네임', '휴대폰', '가입', '예약', '취소', '노쇼', '상태']}
        rows={result.rows.map((row) => ({
          id: row.customerId,
          name: row.name,
          href: `/admin/users/customers/${row.customerId}`,
          checkable: row.withdrawnAt === null,
          cells: (
            <>
              <td className={cn(CELL, 'font-medium')}>{row.name}</td>
              <td className={CELL}>{row.nickname}</td>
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

async function OwnerList({ query, sort, page }: ListInput) {
  const result = await selectOwners(getDb(), query, sort, page);
  return (
    <ListFrame tab="owners" query={query} sort={sort} result={result}>
      <UserCheckTable
        key={`owners:${query}`}
        audience="owner"
        pickable={result.pickable}
        query={query}
        minWidth="min-w-[55rem]"
        headers={['이름', '샵', '입점', '휴대폰', '매물', '가입', '상태']}
        rows={result.rows.map((row) => ({
          id: row.ownerId,
          name: row.name,
          // 원장님 상세는 그 샵의 입점 심사 상세다. 샵이 없는 계정(드묾)은 상세가 없다
          href: row.shopId ? `/admin/shops/${row.shopId}` : null,
          checkable: row.withdrawnAt === null,
          cells: (
            <>
              <td className={cn(CELL, 'font-medium')}>{row.name}</td>
              <td className={CELL}>{row.shopName ?? '-'}</td>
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

function NoUsers({ query, label }: { query: string; label: string }) {
  return (
    <EmptyState
      title={query ? `'${query}'에 맞는 ${label}이 없어요` : `${label}이 없어요`}
      className="rounded-xl bg-card"
    />
  );
}

function AccountBadge({ withdrawnAt }: { withdrawnAt: Date | null }) {
  return withdrawnAt ? (
    <Badge variant="destructive">탈퇴</Badge>
  ) : (
    <Badge variant="secondary">이용 중</Badge>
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
