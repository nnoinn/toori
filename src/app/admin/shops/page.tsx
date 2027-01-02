import { Suspense } from 'react';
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
import { categoryLabel } from '@/server/policy';
import { SHOP_CATEGORY_KEYS } from '@/server/policy/catalog';

import { selectShopRegions } from '../filter-condition';
import { DateRangeFields, FilterForm, RegionField, SelectField } from '../filter-form';
import { SearchField } from '../search-form';
import { SortableHead } from '../sortable-head';
import { AiReviewBadge } from './ai-review-badge';
import { CATEGORY_CHANGE_LABEL } from './format';
import {
  clearedShopsHref,
  hasReviewFilter,
  keptReviewValues,
  REVIEW_FILTER_LABELS,
  REVIEW_FILTERS,
  type ReviewFilter,
  type ReviewSortColumn,
  reviewSortRule,
  SHOPS_PATH,
  shopsHref,
  shopTabHref,
  toReviewParams,
  toReviewSort,
} from './list-params';
import { selectShopsForReview } from './queries';
import { StatusBadge } from './status-badge';
import { NAME_CELL, TableBox } from '../table-box';

export const metadata: Metadata = { title: '입점 승인' };

type SearchParams = Promise<
  Record<'status' | 'q' | 'sort' | 'from' | 'to' | 'category' | 'region' | 'page', SearchValue>
>;

/** 검색 칸과 거르기 줄을 한 번에 보내는 폼 */
const FILTER_FORM = 'shop-review-filter';

const HEAD_CELL = 'px-4 py-3 font-medium whitespace-nowrap';
const CELL = 'px-4 py-3';

const EMPTY_TITLES: Partial<Record<ReviewFilter, string>> = {
  pending: '승인을 기다리는 샵이 없어요',
  ai_auto: 'AI가 자동 승인한 샵이 없어요',
};

// 입점 승인 목록 (A-101). 주소: /admin/shops?status=pending|rejected|approved|ai_auto|all(기본 승인 대기)&q=검색어&sort=열_순서&from=&to=(신청한 날)&category=업종&region=시·군·구 코드&page=쪽. PC 기준
// 줄을 한 번 누르면 선택, 두 번 누르거나 Enter·[상세]로 심사 화면이 열리고, 표 제목을 누르면 그 열로 정렬한다(#360 1번, #1075).
// 승인된 샵이 업종을 바꿔서 다시 심사받으면 업종 아래에 [업종 변경]이 붙는다(AIREVIEW-13). 옆에 붙이면 칸이 넓어져 다른 샵 줄까지 접힌다.
// 한 쪽에 20곳씩 끝까지 볼 수 있고, 거르기나 정렬을 바꾸거나 검색하면 1쪽부터 다시 본다(#1010)
export default function AdminShopsPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <main className="flex flex-1 flex-col gap-4 p-6">
      <h1 className="text-xl font-bold">입점 승인</h1>
      <Suspense fallback={<ListSkeleton />}>
        <ShopList searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function ShopList({ searchParams }: { searchParams: SearchParams }) {
  const admin = await ensureAdminPage();
  const raw = await searchParams;
  const asked = toReviewParams({
    status: firstParam(raw.status),
    q: firstParam(raw.q),
    sort: firstParam(raw.sort),
    from: firstParam(raw.from),
    to: firstParam(raw.to),
    category: firstParam(raw.category),
    region: firstParam(raw.region),
    page: firstParam(raw.page),
  });
  const { filter, query, category, region } = asked;
  await recordAdminAccess(admin.userId, {
    action: 'search',
    targetType: 'list',
    path: shopsHref({ ...asked, query: '' }),
    query,
  });
  const db = getDb();
  const sort = toReviewSort(asked.sort, filter);
  const [result, regions] = await Promise.all([
    selectShopsForReview(db, { ...asked, sort }),
    selectShopRegions(db),
  ]);
  const params = { ...asked, page: result.page };
  const filtered = hasReviewFilter(params);
  const head = (column: ReviewSortColumn, label: string) => (
    <SortableHead
      label={label}
      column={column}
      rule={reviewSortRule(filter)}
      sort={sort}
      href={(value) => shopsHref({ ...params, sort: value, page: 1 })}
      className={HEAD_CELL}
    />
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="입점 상태" className="flex gap-2">
          {REVIEW_FILTERS.map((value) => (
            <Link
              key={value}
              href={shopTabHref(params, value)}
              aria-current={value === filter ? 'page' : undefined}
              className={cn(
                'rounded-full px-3 py-1 text-sm ring-1 ring-foreground/10',
                value === filter ? 'bg-primary text-primary-foreground' : 'bg-card hover:bg-muted',
              )}
            >
              {REVIEW_FILTER_LABELS[value]}
            </Link>
          ))}
        </nav>
        <SearchField
          formId={FILTER_FORM}
          query={query}
          label="입점 승인 검색"
          placeholder="샵 이름, 상호, 대표자, 사업자등록번호 전체"
        />
      </div>
      <FilterForm
        id={FILTER_FORM}
        action={SHOPS_PATH}
        hidden={keptReviewValues(params)}
        clearHref={filtered ? clearedShopsHref(params) : null}
      >
        <DateRangeFields range={params} startLabel="신청한 날 시작" endLabel="신청한 날 끝" />
        <SelectField label="업종" name="category" value={category ?? ''}>
          <option value="">모든 업종</option>
          {SHOP_CATEGORY_KEYS.map((value) => (
            <option key={value} value={value}>
              {categoryLabel(value)}
            </option>
          ))}
        </SelectField>
        <RegionField regions={regions} value={region} />
      </FilterForm>

      <p className="text-sm text-muted-foreground">
        {query || filtered ? '찾은 ' : '모두 '}
        <span className="font-medium text-foreground">
          {result.total.toLocaleString('ko-KR')}곳
        </span>
      </p>

      {result.rows.length === 0 ? (
        <EmptyState
          title={
            query
              ? `'${query}'에 맞는 샵이 없어요`
              : filtered
                ? '고른 조건에 맞는 샵이 없어요'
                : (EMPTY_TITLES[filter] ?? '샵이 없어요')
          }
          className="rounded-xl bg-card"
        />
      ) : (
        <TableBox>
          <table className="w-full min-w-[63rem] text-sm">
            <thead className="text-left text-muted-foreground">
              <tr className="border-b">
                {head('applied', '신청 시각')}
                {head('shop', '샵')}
                <th className={HEAD_CELL}>업종</th>
                <th className={HEAD_CELL}>상호</th>
                <th className={HEAD_CELL}>지역</th>
                {filter === 'pending' ? (
                  <th className={HEAD_CELL}>심사 시각</th>
                ) : (
                  head('reviewed', '심사 시각')
                )}
                <th className={HEAD_CELL}>상태</th>
                <th className={HEAD_CELL}>AI 확인</th>
                <th className={HEAD_CELL}>
                  <span className="sr-only">상세</span>
                </th>
              </tr>
            </thead>
            <SelectableRows>
              {result.rows.map((row) => {
                const href = `/admin/shops/${row.shopId}`;
                return (
                  <SelectableRow key={row.shopId} id={row.shopId} href={href}>
                    <td className={cn(CELL, 'whitespace-nowrap')}>
                      {formatKstDateTime(row.appliedAt)}
                    </td>
                    <td className={cn(CELL, 'font-medium', NAME_CELL)}>{row.name}</td>
                    <td className={CELL}>
                      <span className="flex flex-col items-start gap-1 whitespace-nowrap">
                        {categoryLabel(row.category)}
                        {row.categoryBefore ? (
                          <Badge variant="warning">{CATEGORY_CHANGE_LABEL}</Badge>
                        ) : null}
                      </span>
                    </td>
                    <td className={cn(CELL, NAME_CELL)}>{row.businessName}</td>
                    <td className={CELL}>{row.sigungu}</td>
                    <td className={cn(CELL, 'whitespace-nowrap')}>
                      {row.reviewedAt ? formatKstDateTime(row.reviewedAt) : '-'}
                    </td>
                    <td className={CELL}>
                      <StatusBadge status={row.status} />
                    </td>
                    <td className={CELL}>
                      <AiReviewBadge result={row.aiResult} />
                    </td>
                    <td className={cn(CELL, 'text-right')}>
                      <DetailLink href={href} label={`${row.name} 심사 화면`} />
                    </td>
                  </SelectableRow>
                );
              })}
            </SelectableRows>
          </table>
        </TableBox>
      )}
      <Pagination
        page={result.page}
        pageCount={result.pageCount}
        href={(page) => shopsHref({ ...params, page })}
      />
    </div>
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
