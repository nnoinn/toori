import { Suspense } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';

import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState } from '@/components/ui/state';
import { getDb } from '@/db';
import { getRequestNow } from '@/lib/request-time';
import { formatKstDateTime } from '@/lib/time';
import { cn } from '@/lib/utils';
import { ensureAdminPage } from '@/server/auth';
import { categoryLabel } from '@/server/policy';
import { INACTIVE_SHOP_DAYS } from '@/server/policy/admin';

import { daysAgoText, lastSlotText } from './format';
import { InactiveShopAction } from './inactive-shop-actions';
import { selectInactiveShops } from './queries';

export const metadata: Metadata = { title: '활동이 줄어든 샵' };

const HEAD_CELL = 'px-4 py-3 font-medium';
const CELL = 'px-4 py-3 align-top';
/** 한 화면에 보여 줄 샵 수. 넘으면 "외 N곳"(오래 멈춘 샵부터) */
const LIST_MAX = 200;

// 활동이 줄어든 샵 (A-112, 3단계 3-B). 주소: /admin/shops/inactive. 운영자 첫 화면 카드에서 온다. PC 기준
// INACTIVE_SHOP_DAYS(14일) 넘게 새 매물이 없는 승인된 샵을 오래 멈춘 순으로 보여 주고, 줄마다 [알림 보내기]·[연락함]을 둔다.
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
  const { total, shops } = await selectInactiveShops(getDb(), now, LIST_MAX);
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
      <div className="overflow-x-auto rounded-xl bg-card ring-1 ring-foreground/10">
        <table className="w-full min-w-[56rem] text-sm">
          <thead className="text-left text-muted-foreground">
            <tr className="border-b">
              <th className={HEAD_CELL}>샵</th>
              <th className={HEAD_CELL}>업종</th>
              <th className={HEAD_CELL}>지역</th>
              <th className={HEAD_CELL}>마지막 매물</th>
              <th className={HEAD_CELL}>마지막 알림</th>
              <th className={HEAD_CELL}>마지막 연락</th>
              <th className={HEAD_CELL}>
                <span className="sr-only">할 일</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {shops.map((shop) => (
              <tr key={shop.shopId} className="border-b last:border-b-0">
                <td className={cn(CELL, 'font-medium')}>
                  <Link href={`/admin/shops/${shop.shopId}`} className="hover:underline">
                    {shop.name}
                  </Link>
                </td>
                <td className={CELL}>{categoryLabel(shop.category)}</td>
                <td className={CELL}>{shop.sigungu}</td>
                <td className={cn(CELL, 'whitespace-nowrap')}>{lastSlotText(now, shop)}</td>
                <td className={cn(CELL, 'whitespace-nowrap')}>
                  {shop.lastNoticeAt ? (
                    <span title={formatKstDateTime(shop.lastNoticeAt)}>
                      {daysAgoText(now, shop.lastNoticeAt)}
                    </span>
                  ) : (
                    <span className="text-muted-foreground">-</span>
                  )}
                </td>
                <td className={CELL}>
                  {shop.lastContact ? (
                    <div className="flex flex-col gap-0.5">
                      <span title={formatKstDateTime(shop.lastContact.at)}>
                        {daysAgoText(now, shop.lastContact.at)}
                        {shop.lastContact.adminName ? ` · ${shop.lastContact.adminName}` : ''}
                      </span>
                      {shop.lastContact.memo ? (
                        <span className="line-clamp-2 text-xs text-muted-foreground">
                          {shop.lastContact.memo}
                        </span>
                      ) : null}
                    </div>
                  ) : (
                    <span className="text-muted-foreground">-</span>
                  )}
                </td>
                <td className={cn(CELL, 'text-right')}>
                  <div className="flex justify-end gap-2">
                    <InactiveShopAction kind="notice" shopId={shop.shopId} shopName={shop.name} />
                    <InactiveShopAction kind="contact" shopId={shop.shopId} shopName={shop.name} />
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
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
