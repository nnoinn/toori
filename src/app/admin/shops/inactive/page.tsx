import { Suspense } from 'react';
import type { Metadata } from 'next';

import { Pagination } from '@/components/ui/pagination';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState } from '@/components/ui/state';
import { getDb } from '@/db';
import { getRequestNow } from '@/lib/request-time';
import { firstParam, type SearchValue } from '@/lib/search-params';
import { ensureAdminPage } from '@/server/auth';
import { categoryLabel } from '@/server/policy';
import { INACTIVE_SHOP_DAYS } from '@/server/policy/admin';
import { SHOP_CATEGORY_KEYS } from '@/server/policy/catalog';

import { selectShopRegions } from '../../filter-condition';
import { FilterForm, RegionField, SelectField } from '../../filter-form';
import { sortValue, toListSort } from '../../list-sort';
import { SortableHead } from '../../sortable-head';
import {
  INACTIVE_SHOPS_PATH,
  INACTIVE_SORT,
  inactiveShopRowView,
  inactiveShopsHref,
  type InactiveSortColumn,
  toInactiveShopParams,
} from './format';
import { InactiveShopTable } from './inactive-shop-table';
import { selectInactiveShops } from './queries';

export const metadata: Metadata = { title: '활동이 줄어든 샵' };

type SearchParams = Promise<{
  category?: SearchValue;
  region?: SearchValue;
  sort?: SearchValue;
  page?: SearchValue;
}>;

const HEAD_CELL = 'px-4 py-3 font-medium';

// 활동이 줄어든 샵 (A-112, 3단계 3-B). 주소: /admin/shops/inactive?category=&region=시·군·구 코드&sort=열_순서&page=2. 운영자 첫 화면 카드에서 온다. PC 기준
// INACTIVE_SHOP_DAYS(14일) 넘게 새 매물이 없는 승인된 샵을 오래 멈춘 순으로 보여 주고(표 제목으로 바꾼다, #1075), 줄마다 [알림 보내기]·[연락함]을 둔다.
// 줄을 두 번 누르면 샵 상세가 열리고, 체크 칸으로 고른 샵에 한꺼번에 알림을 보낸다(12/15 nnoinn, 표는 inactive-shop-table.tsx).
// 한 쪽에 20곳씩 번호 쪽으로 끝까지 본다. 고르기는 보이는 쪽만이고, 쪽을 넘기거나 거르기·정렬을 바꾸면 고른 것을 푼다(#1010).
// 고객 정보는 읽지 않아서 열람 기록은 남기지 않는다. 관리자가 아니면 404(<Suspense> 안에서 확인)
export default function AdminInactiveShopsPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <main className="flex flex-1 flex-col gap-4 p-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-xl font-bold">활동이 줄어든 샵</h1>
        <p className="text-sm text-muted-foreground">
          {INACTIVE_SHOP_DAYS}일 넘게 새 매물을 올리지 않은 승인된 샵이에요(매물을 한 번도 올리지
          않았으면 승인된 날부터 세요). 게시를 멈춘 샵은 빼요.
        </p>
      </div>
      <Suspense fallback={<ListSkeleton />}>
        <InactiveShopList searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function InactiveShopList({ searchParams }: { searchParams: SearchParams }) {
  await ensureAdminPage();
  const raw = await searchParams;
  const asked = toInactiveShopParams({
    category: firstParam(raw.category),
    region: firstParam(raw.region),
    sort: firstParam(raw.sort),
    page: firstParam(raw.page),
  });
  const now = await getRequestNow();
  const db = getDb();
  const sort = toListSort(asked.sort, INACTIVE_SORT);
  const [{ rows, total, page, pageCount }, regions] = await Promise.all([
    selectInactiveShops(db, now, { ...asked, sort }),
    selectShopRegions(db),
  ]);
  const params = { ...asked, page };
  const filtered = Boolean(params.category || params.region);
  const head = (column: InactiveSortColumn, label: string) => (
    <SortableHead
      label={label}
      column={column}
      rule={INACTIVE_SORT}
      sort={sort}
      href={(value) => inactiveShopsHref({ ...params, sort: value, page: 1 })}
      className={HEAD_CELL}
    />
  );
  return (
    <div className="flex flex-col gap-4">
      <FilterForm
        id="inactive-shop-filter"
        action={INACTIVE_SHOPS_PATH}
        hidden={params.sort === sortValue(INACTIVE_SORT.initial) ? {} : { sort: params.sort }}
        clearHref={filtered ? inactiveShopsHref({ sort: params.sort }) : null}
      >
        <SelectField label="업종" name="category" value={params.category ?? ''}>
          <option value="">전체</option>
          {SHOP_CATEGORY_KEYS.map((value) => (
            <option key={value} value={value}>
              {categoryLabel(value)}
            </option>
          ))}
        </SelectField>
        <RegionField regions={regions} value={params.region} />
      </FilterForm>
      {rows.length === 0 ? (
        <EmptyState
          title={filtered ? '고른 조건에 맞는 샵이 없어요' : '활동이 줄어든 샵이 없어요'}
          className="rounded-xl bg-card"
        />
      ) : (
        <div className="flex flex-col gap-2">
          <p className="text-sm text-muted-foreground">
            {filtered ? '찾은 샵 ' : '모두 '}
            <span className="font-medium text-foreground">{total.toLocaleString('ko-KR')}</span>곳
          </p>
          {/* key: 쪽·거르기·정렬이 바뀌면 앞에서 고른 샵과 보낸 결과 안내를 지운다. 안 보이는 샵이 고른 채로 남지 않는다 */}
          <InactiveShopTable
            key={inactiveShopsHref(params)}
            head={
              <>
                {head('shop', '샵')}
                <th className={HEAD_CELL}>업종</th>
                <th className={HEAD_CELL}>지역</th>
                {head('since', '마지막 매물')}
                <th className={HEAD_CELL}>마지막 알림</th>
                <th className={HEAD_CELL}>마지막 연락</th>
              </>
            }
            rows={rows.map((shop) => inactiveShopRowView(now, shop))}
          />
          <Pagination
            page={page}
            pageCount={pageCount}
            href={(value) => inactiveShopsHref({ ...params, page: value })}
          />
        </div>
      )}
    </div>
  );
}

function ListSkeleton() {
  return (
    <div className="flex flex-col gap-4" aria-busy="true" aria-label="불러오는 중">
      <Skeleton className="h-6 w-40" />
      <Skeleton className="h-64 w-full rounded-xl" />
    </div>
  );
}
