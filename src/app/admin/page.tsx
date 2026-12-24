import { Suspense } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { getDb } from '@/db';
import { formatWon } from '@/lib/format';
import { getRequestNow } from '@/lib/request-time';
import type { SearchValue } from '@/lib/search-params';
import { formatKstDateTime } from '@/lib/time';
import { selectPriceRaises } from '@/server/admin/price-raises-store';
import { ensureAdminPage } from '@/server/auth';
import { INACTIVE_SHOP_DAYS, PRICE_RAISE_DAYS } from '@/server/policy/admin';

import { OPTION_REFUNDS_PATH } from './disputes/option-refunds/format';
import { countOptionRefundReviews } from './disputes/option-refunds/queries';
import { selectOpenDisputeSummary } from './disputes/queries';
import { countOpenInquiries } from './inquiries/queries';
import { MetricsSection, MetricsSkeleton } from './metrics/metrics-section';
import { countOpenReports } from './reports/queries';
import { countPaymentIssues } from './payment-issues/queries';
import { countActiveHolds } from './settlements/hold-queries';
import { selectOutstandingPenalties } from './settlements/queries';
import { DOC_WAIT_CARD, docWaitCountText, docWaitShopText } from './shops/doc-wait-format';
import { countDocWaits, selectDocWaitShops } from './shops/doc-wait-queries';
import { INACTIVE_SHOPS_PATH, lastSlotText } from './shops/inactive/format';
import { selectInactiveShopsForHome } from './shops/inactive/queries';
import { PRICE_RAISES_PATH, priceRaisedText } from './shops/price-raises/format';
import { countPendingShops, selectPublishPausedShops } from './shops/queries';

export const metadata: Metadata = { title: '운영자' };

/** 게시 멈춘 샵 카드에 이름을 보여 줄 샵 수. 나머지는 "외 N곳"으로 */
const PAUSED_SHOPS_SHOWN = 3;
/** 활동이 줄어든 샵 카드에 이름을 보여 줄 샵 수(오래 멈춘 샵부터). 나머지는 "외 N곳"으로 */
const INACTIVE_SHOPS_SHOWN = 5;
/** 등록증 가리기 대기 카드에 이름을 보여 줄 샵 수(기한이 가까운 것부터). 나머지는 "외 N곳"으로 */
const DOC_WAIT_SHOPS_SHOWN = 5;
/** 정가 확인 카드에 보여 줄 메뉴 수(늦게 올린 것부터). 나머지는 "외 N건"으로 */
const PRICE_RAISES_SHOWN = 3;

// 운영자 첫 화면. 날마다 확인할 일을 카드로 모아 보고, 누르면 그 화면으로 간다(11/20).
// 입점 승인(A-101) 대기, 결제·환불 확인(#373 ①), 확인 중인 이의제기(A-104), 넘어온 옵션 환불 신청(S-111 ③), 정산 보류(#373 ②), 미수 패널티(A-105),
// 게시 멈춘 샵(#373 ④), 확인 중인 신고(A-111), 활동이 줄어든 샵(A-112), 등록증 가리기 대기(A-115 #907),
// 정가 확인(A-113). 예약 작업 경고와 알림 확인은 모든 운영자 화면 위쪽에 따로 뜬다.
// 그 아래에 최근 7일·30일 핵심 지표(A-106)를 둔다(/admin?days=30).
// 고객 정보는 읽지 않아서 열람 기록은 남기지 않는다. 관리자가 아니면 404(<Suspense> 안에서 확인). PC 기준
export default function AdminHomePage({
  searchParams,
}: {
  searchParams: Promise<{ days?: SearchValue }>;
}) {
  return (
    <main className="flex flex-1 flex-col gap-4 p-6">
      <h1 className="text-xl font-bold">운영자 화면</h1>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        <Suspense fallback={<CardSkeleton />}>
          <PendingShopsCard />
        </Suspense>
        <Suspense fallback={<CardSkeleton />}>
          <DocWaitsCard />
        </Suspense>
        <Suspense fallback={<CardSkeleton />}>
          <PaymentIssuesCard />
        </Suspense>
        <Suspense fallback={<CardSkeleton />}>
          <OpenDisputesCard />
        </Suspense>
        <Suspense fallback={<CardSkeleton />}>
          <OptionRefundReviewsCard />
        </Suspense>
        <Suspense fallback={<CardSkeleton />}>
          <OpenReportsCard />
        </Suspense>
        <Suspense fallback={<CardSkeleton />}>
          <OpenInquiriesCard />
        </Suspense>
        <Suspense fallback={<CardSkeleton />}>
          <SettlementHoldsCard />
        </Suspense>
        <Suspense fallback={<CardSkeleton />}>
          <OutstandingPenaltiesCard />
        </Suspense>
        <Suspense fallback={<CardSkeleton />}>
          <PublishPausedShopsCard />
        </Suspense>
        <Suspense fallback={<CardSkeleton />}>
          <InactiveShopsCard />
        </Suspense>
        <Suspense fallback={<CardSkeleton />}>
          <PriceRaisesCard />
        </Suspense>
      </div>
      <Suspense fallback={<MetricsSkeleton />}>
        <MetricsSection searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function PendingShopsCard() {
  await ensureAdminPage();
  const pending = await countPendingShops(getDb());
  return (
    <LinkCard
      href="/admin/shops"
      title="입점 승인"
      description="사업자 정보를 확인하고 승인하거나 반려해요"
    >
      <p className="text-2xl font-bold">
        승인 대기 <span className="text-primary">{pending}</span>곳
      </p>
    </LinkCard>
  );
}

// 등록증 가리기 대기(A-115 '가리기 대기', #907 12/22 nnoinn): 정기 작업이 다시 가리고 있는 새 등록증을 이유와 함께 센다.
// 모아 보는 화면이 없어서 게시 멈춘 샵처럼 카드 안에 샵 이름을 바로 보여 주고(누르면 샵 상세), 카드 전체는 링크로 감싸지 않는다
async function DocWaitsCard() {
  await ensureAdminPage();
  const db = getDb();
  const [counts, shops] = await Promise.all([
    countDocWaits(db),
    selectDocWaitShops(db, DOC_WAIT_SHOPS_SHOWN),
  ]);
  const total = counts.ai_limit + counts.ai_unavailable;
  const more = total - shops.length;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{DOC_WAIT_CARD.title}</CardTitle>
        <CardDescription>{DOC_WAIT_CARD.description}</CardDescription>
      </CardHeader>
      <CardContent>
        <p className="text-2xl font-bold">
          <span className={total > 0 ? 'text-destructive' : 'text-primary'}>{total}</span>건
        </p>
        {total > 0 ? (
          <>
            <p className="mt-1 text-sm text-muted-foreground">{docWaitCountText(counts)}</p>
            <ul className="mt-2 flex flex-col gap-1 text-sm">
              {shops.map((shop) => (
                <li key={shop.shopId} className="flex justify-between gap-3">
                  <Link href={`/admin/shops/${shop.shopId}`} className="truncate hover:underline">
                    {shop.name}
                  </Link>
                  <span className="whitespace-nowrap text-muted-foreground">
                    {docWaitShopText(shop)}
                  </span>
                </li>
              ))}
              {more > 0 ? <li className="text-muted-foreground">외 {more}곳</li> : null}
            </ul>
          </>
        ) : null}
      </CardContent>
    </Card>
  );
}

async function PaymentIssuesCard() {
  await ensureAdminPage();
  const issues = await countPaymentIssues(getDb(), await getRequestNow());
  return (
    <LinkCard
      href="/admin/payment-issues"
      title="결제·환불 확인"
      description="정리 작업이 고치지 못한 결제·환불을 다시 시도해요"
    >
      <p className="text-2xl font-bold">
        확인할 건 <span className={issues > 0 ? 'text-destructive' : 'text-primary'}>{issues}</span>
        건
      </p>
    </LinkCard>
  );
}

async function OpenDisputesCard() {
  await ensureAdminPage();
  const { count, oldestReceivedAt } = await selectOpenDisputeSummary(getDb());
  return (
    <LinkCard
      href="/admin/disputes"
      title="이의제기"
      description="결론이 날 때까지 그 거래는 정산하지 않아요"
    >
      <p className="text-2xl font-bold">
        확인 중 <span className={count > 0 ? 'text-destructive' : 'text-primary'}>{count}</span>건
      </p>
      {oldestReceivedAt ? (
        <p className="mt-1 text-sm text-muted-foreground">
          가장 오래된 접수 {formatKstDateTime(oldestReceivedAt)}
        </p>
      ) : null}
    </LinkCard>
  );
}

async function OptionRefundReviewsCard() {
  await ensureAdminPage();
  const { count, oldestAt } = await countOptionRefundReviews(getDb(), await getRequestNow());
  return (
    <LinkCard
      href={OPTION_REFUNDS_PATH}
      title="옵션 환불 신청"
      description="원장님이 답하지 않았거나 노쇼로 처리돼 넘어왔어요. 답할 때까지 정산하지 않아요"
    >
      <p className="text-2xl font-bold">
        답할 신청 <span className={count > 0 ? 'text-destructive' : 'text-primary'}>{count}</span>건
      </p>
      {oldestAt ? (
        <p className="mt-1 text-sm text-muted-foreground">
          가장 오래된 신청 {formatKstDateTime(oldestAt)}에 넘어옴
        </p>
      ) : null}
    </LinkCard>
  );
}

async function OpenReportsCard() {
  await ensureAdminPage();
  const { targets, reports } = await countOpenReports(getDb());
  return (
    <LinkCard
      href="/admin/reports"
      title="신고"
      description="대상 화면에서 조치한 뒤 [조치함]이나 [문제 없음]으로 처리해요"
    >
      <p className="text-2xl font-bold">
        확인 중 <span className={targets > 0 ? 'text-destructive' : 'text-primary'}>{targets}</span>
        곳
      </p>
      {reports > 0 ? <p className="mt-1 text-sm text-muted-foreground">신고 {reports}건</p> : null}
    </LinkCard>
  );
}

async function OpenInquiriesCard() {
  await ensureAdminPage();
  const { count, oldestAt } = await countOpenInquiries(getDb());
  return (
    <LinkCard
      href="/admin/inquiries"
      title="문의"
      description="고객·원장님이 앱에서 보낸 문의에 답변해요"
    >
      <p className="text-2xl font-bold">
        답변 대기 <span className={count > 0 ? 'text-destructive' : 'text-primary'}>{count}</span>건
      </p>
      {oldestAt ? (
        <p className="mt-1 text-sm text-muted-foreground">
          가장 오래된 문의 {formatKstDateTime(oldestAt)}
        </p>
      ) : null}
    </LinkCard>
  );
}

async function SettlementHoldsCard() {
  await ensureAdminPage();
  const holds = await countActiveHolds(getDb());
  return (
    <LinkCard
      href="/admin/settlements"
      title="정산 보류"
      description="풀 때까지 목요일 정산에 묶지 않아요"
    >
      <p className="text-2xl font-bold">
        거래 <span className="text-primary">{holds.reservations}</span>건 · 샵 전체{' '}
        <span className="text-primary">{holds.shops}</span>곳
      </p>
    </LinkCard>
  );
}

async function OutstandingPenaltiesCard() {
  await ensureAdminPage();
  const rows = await selectOutstandingPenalties(getDb());
  const total = rows.reduce((sum, row) => sum + row.remaining, 0);
  return (
    <LinkCard
      href="/admin/settlements"
      title="미수 패널티"
      description="다음 정산에서 떼는 원장님 패널티예요"
    >
      <p className="text-2xl font-bold">
        샵 <span className="text-primary">{rows.length}</span>곳
      </p>
      {rows.length > 0 ? (
        <p className="mt-1 text-sm text-muted-foreground">모두 {formatWon(total)}</p>
      ) : null}
    </LinkCard>
  );
}

// 게시 멈춘 샵은 모아 보는 화면이 없어서 카드 안에 샵 이름을 바로 보여 주고(누르면 샵 상세), 카드 전체는 링크로 감싸지 않는다
async function PublishPausedShopsCard() {
  await ensureAdminPage();
  const { total, shops } = await selectPublishPausedShops(getDb(), PAUSED_SHOPS_SHOWN);
  const more = total - shops.length;
  return (
    <Card>
      <CardHeader>
        <CardTitle>게시 멈춘 샵</CardTitle>
        <CardDescription>샵 상세에서 게시를 다시 열 수 있어요</CardDescription>
      </CardHeader>
      <CardContent>
        <p className="text-2xl font-bold">
          <span className="text-primary">{total}</span>곳
        </p>
        {shops.length > 0 ? (
          <ul className="mt-2 flex flex-col gap-1 text-sm">
            {shops.map((shop) => (
              <li key={shop.shopId} className="flex justify-between gap-3">
                <Link href={`/admin/shops/${shop.shopId}`} className="truncate hover:underline">
                  {shop.name}
                </Link>
                <span className="whitespace-nowrap text-muted-foreground">
                  {formatKstDateTime(shop.pausedAt)}부터
                </span>
              </li>
            ))}
            {more > 0 ? <li className="text-muted-foreground">외 {more}곳</li> : null}
          </ul>
        ) : null}
      </CardContent>
    </Card>
  );
}

// 활동이 줄어든 샵(A-112): INACTIVE_SHOP_DAYS 넘게 새 매물이 없는 승인된 샵. [연락함]을 남긴 지 그 날수가 안 된 샵은 세지 않는다(🟡).
// 누르면 목록(/admin/shops/inactive)에서 [알림 보내기]·[연락함]을 한다
async function PriceRaisesCard() {
  await ensureAdminPage();
  const { total, rows } = await selectPriceRaises(getDb(), await getRequestNow(), {
    limit: PRICE_RAISES_SHOWN,
    uncheckedOnly: true,
  });
  const more = total - rows.length;
  return (
    <LinkCard
      href={PRICE_RAISES_PATH}
      title="정가 확인"
      description={`정가를 올린 지 ${PRICE_RAISE_DAYS}일 안에 그 메뉴로 매물을 올렸어요`}
    >
      <p className="text-2xl font-bold">
        확인할 건 <span className="text-primary">{total}</span>건
      </p>
      {rows.length > 0 ? (
        <ul className="mt-2 flex flex-col gap-1 text-sm">
          {rows.map((row) => (
            <li key={row.menuId} className="flex justify-between gap-3">
              <span className="truncate">
                {row.shopName} · {row.menuName}
              </span>
              <span className="whitespace-nowrap text-muted-foreground">
                {priceRaisedText(row)}
              </span>
            </li>
          ))}
          {more > 0 ? <li className="text-muted-foreground">외 {more}건</li> : null}
        </ul>
      ) : null}
    </LinkCard>
  );
}

async function InactiveShopsCard() {
  await ensureAdminPage();
  const now = await getRequestNow();
  const { total, shops } = await selectInactiveShopsForHome(getDb(), now, INACTIVE_SHOPS_SHOWN);
  const more = total - shops.length;
  return (
    <LinkCard
      href={INACTIVE_SHOPS_PATH}
      title="활동이 줄어든 샵"
      description={`${INACTIVE_SHOP_DAYS}일 넘게 새 매물이 없어요. 최근에 연락한 샵은 세지 않아요`}
    >
      <p className="text-2xl font-bold">
        <span className="text-primary">{total}</span>곳
      </p>
      {shops.length > 0 ? (
        <ul className="mt-2 flex flex-col gap-1 text-sm">
          {shops.map((shop) => (
            <li key={shop.shopId} className="flex justify-between gap-3">
              <span className="truncate">{shop.name}</span>
              <span className="whitespace-nowrap text-muted-foreground">
                {lastSlotText(now, shop)}
              </span>
            </li>
          ))}
          {more > 0 ? <li className="text-muted-foreground">외 {more}곳</li> : null}
        </ul>
      ) : null}
    </LinkCard>
  );
}

function LinkCard({
  href,
  title,
  description,
  children,
}: {
  href: string;
  title: string;
  description: string;
  children: React.ReactNode;
}) {
  return (
    <Link href={href}>
      <Card className="h-full transition-colors hover:bg-muted/50">
        <CardHeader>
          <CardTitle>{title}</CardTitle>
          <CardDescription>{description}</CardDescription>
        </CardHeader>
        <CardContent>{children}</CardContent>
      </Card>
    </Link>
  );
}

function CardSkeleton() {
  return <Skeleton className="h-36 w-full rounded-xl" />;
}
