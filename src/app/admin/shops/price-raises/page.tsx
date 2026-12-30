import { Suspense } from 'react';
import type { Metadata } from 'next';

import { Pagination } from '@/components/ui/pagination';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState } from '@/components/ui/state';
import { getDb } from '@/db';
import { getRequestNow } from '@/lib/request-time';
import { firstParam, type SearchValue } from '@/lib/search-params';
import { ensureAdminPage } from '@/server/auth';
import { PRICE_RAISE_DAYS, PRICE_RAISE_LIST_DAYS } from '@/server/policy/admin';

import { selectShopRegions } from '../../filter-condition';
import { FilterForm, RegionField } from '../../filter-form';
import { sortValue, toListSort } from '../../list-sort';
import {
  PRICE_RAISE_SORT,
  PRICE_RAISES_PATH,
  priceRaiseRowView,
  priceRaisesHref,
  toPriceRaiseParams,
} from './format';
import { PriceRaiseTable } from './price-raise-table';
import { selectPriceRaisePage } from './queries';

export const metadata: Metadata = { title: '정가 확인' };

type SearchParams = Promise<{ region?: SearchValue; sort?: SearchValue; page?: SearchValue }>;

// 정가 부풀리기 감지 (A-113, 3단계 3-B). 주소: /admin/shops/price-raises?region=시·군·구 코드&sort=열_순서&page=2. 운영자 첫 화면 카드에서 온다. PC 기준
// 정가를 올린 지 PRICE_RAISE_DAYS(7일) 안에 그 메뉴로 매물을 올린 곳을 메뉴마다 한 줄로, 확인하지 않은 것부터 보여 준다.
// 지역으로 거르고, [매물 올린 때]를 눌러 순서를 바꾼다. 순서를 바꿔도 확인하지 않은 것이 먼저다(#1075).
// 한 쪽에 20건씩 번호 쪽으로 끝까지 본다(#1010).
// 표시만 하고 막지 않는다. 가격을 잘못 적어 고친 경우도 걸릴 수 있어서 운영자가 보고 [확인함]을 남긴다.
// 고객 정보는 읽지 않아서 열람 기록은 남기지 않는다. 관리자가 아니면 404(<Suspense> 안에서 확인)
export default function AdminPriceRaisesPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <main className="flex flex-1 flex-col gap-4 p-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-xl font-bold">정가 확인</h1>
        <p className="text-sm text-muted-foreground">
          정가를 올린 지 {PRICE_RAISE_DAYS}일 안에 그 메뉴로 매물을 올린 곳이에요. 최근{' '}
          {PRICE_RAISE_LIST_DAYS}일 것만 보여요. 가격을 잘못 적어 고친 경우도 있으니 할인가를 예전
          정가와 견줘 보세요.
        </p>
      </div>
      <Suspense fallback={<ListSkeleton />}>
        <PriceRaiseList searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function PriceRaiseList({ searchParams }: { searchParams: SearchParams }) {
  await ensureAdminPage();
  const raw = await searchParams;
  const asked = toPriceRaiseParams({
    region: firstParam(raw.region),
    sort: firstParam(raw.sort),
    page: firstParam(raw.page),
  });
  const now = await getRequestNow();
  const db = getDb();
  const sort = toListSort(asked.sort, PRICE_RAISE_SORT);
  const [{ rows, total, unchecked, page, pageCount }, regions] = await Promise.all([
    selectPriceRaisePage(db, now, { ...asked, sort }),
    selectShopRegions(db),
  ]);
  const params = { ...asked, page };
  return (
    <div className="flex flex-col gap-4">
      <FilterForm
        id="price-raise-filter"
        action={PRICE_RAISES_PATH}
        hidden={params.sort === sortValue(PRICE_RAISE_SORT.initial) ? {} : { sort: params.sort }}
        clearHref={params.region ? priceRaisesHref({ sort: params.sort }) : null}
      >
        <RegionField regions={regions} value={params.region} />
      </FilterForm>
      {rows.length === 0 ? (
        <EmptyState
          title={params.region ? '이 지역에는 확인할 정가가 없어요' : '확인할 정가가 없어요'}
          className="rounded-xl bg-card"
        />
      ) : (
        <div className="flex flex-col gap-2">
          <p className="text-sm text-muted-foreground">
            {params.region ? '찾은 ' : '모두 '}
            <span className="font-medium text-foreground">{total.toLocaleString('ko-KR')}</span>건 ·
            확인 필요{' '}
            <span className="font-medium text-foreground">{unchecked.toLocaleString('ko-KR')}</span>
            건
          </p>
          <PriceRaiseTable params={params} rows={rows.map((row) => priceRaiseRowView(now, row))} />
          <Pagination
            page={page}
            pageCount={pageCount}
            href={(value) => priceRaisesHref({ ...params, page: value })}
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
