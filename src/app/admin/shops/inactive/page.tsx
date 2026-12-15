import { Suspense } from 'react';
import type { Metadata } from 'next';

import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState } from '@/components/ui/state';
import { getDb } from '@/db';
import { getRequestNow } from '@/lib/request-time';
import { ensureAdminPage } from '@/server/auth';
import { INACTIVE_SHOP_DAYS, INACTIVE_SHOP_LIST_MAX } from '@/server/policy/admin';

import { inactiveShopRowView } from './format';
import { InactiveShopTable } from './inactive-shop-table';
import { selectInactiveShops } from './queries';

export const metadata: Metadata = { title: '활동이 줄어든 샵' };

// 활동이 줄어든 샵 (A-112, 3단계 3-B). 주소: /admin/shops/inactive. 운영자 첫 화면 카드에서 온다. PC 기준
// INACTIVE_SHOP_DAYS(14일) 넘게 새 매물이 없는 승인된 샵을 오래 멈춘 순으로 보여 주고, 줄마다 [알림 보내기]·[연락함]을 둔다.
// 줄을 두 번 누르면 샵 상세가 열리고, 체크 칸으로 고른 샵에 한꺼번에 알림을 보낸다(12/15 nnoinn, 표는 inactive-shop-table.tsx).
// 고객 정보는 읽지 않아서 열람 기록은 남기지 않는다. 관리자가 아니면 404(<Suspense> 안에서 확인)
export default function AdminInactiveShopsPage() {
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
        <InactiveShopList />
      </Suspense>
    </main>
  );
}

async function InactiveShopList() {
  await ensureAdminPage();
  const now = await getRequestNow();
  const { total, shops } = await selectInactiveShops(getDb(), now, INACTIVE_SHOP_LIST_MAX);
  if (shops.length === 0) {
    return <EmptyState title="활동이 줄어든 샵이 없어요" className="rounded-xl bg-card" />;
  }
  const more = total - shops.length;
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm text-muted-foreground">
        모두 <span className="font-medium text-foreground">{total}</span>곳
        {more > 0 ? ` (오래 멈춘 ${shops.length}곳만 보여요)` : ''}
      </p>
      <InactiveShopTable rows={shops.map((shop) => inactiveShopRowView(now, shop))} />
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
