import { Suspense } from 'react';
import type { Metadata } from 'next';

import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState } from '@/components/ui/state';
import { getDb } from '@/db';
import { getRequestNow } from '@/lib/request-time';
import { selectPriceRaises } from '@/server/admin/price-raises-store';
import { ensureAdminPage } from '@/server/auth';
import {
  PRICE_RAISE_DAYS,
  PRICE_RAISE_LIST_DAYS,
  PRICE_RAISE_LIST_MAX,
} from '@/server/policy/admin';

import { priceRaiseRowView } from './format';
import { PriceRaiseTable } from './price-raise-table';

export const metadata: Metadata = { title: '정가 확인' };

// 정가 부풀리기 감지 (A-113, 3단계 3-B). 주소: /admin/shops/price-raises. 운영자 첫 화면 카드에서 온다. PC 기준
// 정가를 올린 지 PRICE_RAISE_DAYS(7일) 안에 그 메뉴로 매물을 올린 곳을 메뉴마다 한 줄로, 확인하지 않은 것부터 보여 준다.
// 표시만 하고 막지 않는다. 가격을 잘못 적어 고친 경우도 걸릴 수 있어서 운영자가 보고 [확인함]을 남긴다.
// 고객 정보는 읽지 않아서 열람 기록은 남기지 않는다. 관리자가 아니면 404(<Suspense> 안에서 확인)
export default function AdminPriceRaisesPage() {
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
        <PriceRaiseList />
      </Suspense>
    </main>
  );
}

async function PriceRaiseList() {
  await ensureAdminPage();
  const now = await getRequestNow();
  const { total, unchecked, rows } = await selectPriceRaises(getDb(), now, {
    limit: PRICE_RAISE_LIST_MAX,
  });
  if (rows.length === 0) {
    return <EmptyState title="확인할 정가가 없어요" className="rounded-xl bg-card" />;
  }
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm text-muted-foreground">
        모두 <span className="font-medium text-foreground">{total}</span>건 · 확인 필요{' '}
        <span className="font-medium text-foreground">{unchecked}</span>건
        {total > rows.length ? ` (확인할 것부터 ${rows.length}건만 보여요)` : ''}
      </p>
      <PriceRaiseTable rows={rows.map((row) => priceRaiseRowView(now, row))} />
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
