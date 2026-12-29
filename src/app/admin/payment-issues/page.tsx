import { Suspense } from 'react';
import { formatReservationCode } from '@/components/ui/reservation-code';
import type { Metadata } from 'next';
import Link from 'next/link';

import { Pagination } from '@/components/ui/pagination';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState } from '@/components/ui/state';
import { getDb } from '@/db';
import { formatWon } from '@/lib/format';
import { getRequestNow } from '@/lib/request-time';
import { firstParam, type SearchValue } from '@/lib/search-params';
import { formatKst, formatKstDateTime } from '@/lib/time';
import { cn } from '@/lib/utils';
import { recordAdminAccess } from '@/server/admin/access-log';
import { ensureAdminPage } from '@/server/auth';
import { STUCK_CANCEL_MINUTES, STUCK_ORDER_MINUTES } from '@/server/policy';

import { type PageResult, toPageNumber } from '../lookup';
import { labelRefundReason } from '../reservations/format';
import {
  labelFailureCode,
  PAYMENT_ISSUE_ANCHORS,
  type PaymentIssueList,
  type PaymentIssuePages,
  paymentIssuesHref,
  STUCK_ORDER_LABELS,
} from './format';
import { IssueAction } from './issue-action';
import {
  type RefundReviewRow,
  selectRefundReviews,
  selectStuckCancels,
  selectStuckOrders,
  type StuckCancelRow,
  type StuckOrderRow,
  stuckSince,
} from './queries';

export const metadata: Metadata = { title: '결제·환불 확인' };

type SearchParams = Promise<{
  ordersPage?: SearchValue;
  cancelsPage?: SearchValue;
  reviewsPage?: SearchValue;
}>;

const HEAD_CELL = 'px-4 py-3 font-medium whitespace-nowrap';
const CELL = 'px-4 py-3';

// 결제·환불 확인 (#373 ①). 결제 정리 작업(10분마다)이 고치지 못하고 남은 주문·환불과, 금액 확인이 필요한 환불을 한 화면에 모은다.
// [다시 시도]는 정리 작업과 같은 처리를 한 번 더 하고, [확인함]은 확인했다고 기록만 한다. 둘 다 사유가 필수다.
// 주소: /admin/payment-issues?ordersPage=&cancelsPage=&reviewsPage=. 세 목록의 쪽(20건씩)을 따로 넘긴다(#1010)
export default function AdminPaymentIssuesPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <main className="flex flex-1 flex-col gap-6 p-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-xl font-bold">결제·환불 확인</h1>
        <p className="text-sm text-muted-foreground">
          결제 정리 작업(10분마다)이 고치지 못하고 남은 건이에요. [다시 시도]는 정리 작업과 같은
          처리를 한 번 더 하고, 금액은 지금 계산 그대로예요. 결과를 모르면 포트원 콘솔에서 결제
          번호로 찾아 보세요.
        </p>
      </div>
      <Suspense fallback={<ListSkeleton />}>
        <Issues searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function Issues({ searchParams }: { searchParams: SearchParams }) {
  const admin = await ensureAdminPage();
  const params = await searchParams;
  const requested: PaymentIssuePages = {
    orders: toPageNumber(firstParam(params.ordersPage)),
    cancels: toPageNumber(firstParam(params.cancelsPage)),
    reviews: toPageNumber(firstParam(params.reviewsPage)),
  };
  await recordAdminAccess(admin.userId, {
    action: 'search',
    targetType: 'list',
    path: paymentIssuesHref(requested),
  });
  const db = getDb();
  const since = stuckSince(await getRequestNow());
  const [stuckOrders, stuckCancels, reviews] = await Promise.all([
    selectStuckOrders(db, { createdBefore: since.orders, page: requested.orders }),
    selectStuckCancels(db, { requestedBefore: since.cancels, page: requested.cancels }),
    selectRefundReviews(db, requested.reviews),
  ]);
  // 한 목록의 쪽을 넘겨도 나머지 두 목록은 지금 보는 쪽 그대로 둔다
  const pages: PaymentIssuePages = {
    orders: stuckOrders.page,
    cancels: stuckCancels.page,
    reviews: reviews.page,
  };

  return (
    <div className="flex flex-col gap-8">
      <Section
        list="orders"
        pages={pages}
        title="정리되지 않은 주문"
        description={`만든 지 ${STUCK_ORDER_MINUTES}분이 지났는데 아직 결제 대기이거나, 결제는 됐는데 예약이 확정되지 않은 주문이에요. 결제가 됐는데 예약이 안 된 주문은 정리하면 결제가 취소돼요.`}
        empty="정리되지 않은 주문이 없어요"
        result={stuckOrders}
      >
        {stuckOrders.rows.length > 0 ? <StuckOrdersTable rows={stuckOrders.rows} /> : null}
      </Section>
      <Section
        list="cancels"
        pages={pages}
        title="끝나지 않은 환불"
        description={`취소를 요청한 지 ${STUCK_CANCEL_MINUTES}분이 지났는데 환불 결과가 정해지지 않은 고객 취소·합의 후 취소·원장님 사정 취소·예약 무효와 하지 않은 옵션 돌려주기예요.`}
        empty="끝나지 않은 환불이 없어요"
        result={stuckCancels}
      >
        {stuckCancels.rows.length > 0 ? <StuckCancelsTable rows={stuckCancels.rows} /> : null}
      </Section>
      <Section
        list="reviews"
        pages={pages}
        title="금액 확인이 필요한 환불"
        description="포트원이 돌려준 금액이 계산과 달랐던 환불이에요. 돈은 이미 실제 금액으로 돌아갔어요. 포트원 콘솔에서 확인하고 [확인함]을 눌러 주세요."
        empty="확인할 환불이 없어요"
        result={reviews}
      >
        {reviews.rows.length > 0 ? <RefundReviewsTable rows={reviews.rows} /> : null}
      </Section>
    </div>
  );
}

function Section({
  list,
  pages,
  title,
  description,
  empty,
  result,
  children,
}: {
  list: PaymentIssueList;
  /** 세 목록이 지금 보여 주는 쪽 */
  pages: PaymentIssuePages;
  title: string;
  description: string;
  empty: string;
  result: Pick<PageResult<unknown>, 'total' | 'page' | 'pageCount'>;
  children: React.ReactNode;
}) {
  return (
    <section id={PAYMENT_ISSUE_ANCHORS[list]} className="flex scroll-mt-4 flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h2 className="font-semibold">{title}</h2>
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>
      {result.total > 0 ? (
        <p className="text-sm text-muted-foreground">
          모두{' '}
          <span className="font-medium text-foreground">
            {result.total.toLocaleString('ko-KR')}건
          </span>
        </p>
      ) : null}
      {children ?? <EmptyState title={empty} className="rounded-xl bg-card py-8" />}
      <Pagination
        page={result.page}
        pageCount={result.pageCount}
        href={(value) =>
          `${paymentIssuesHref({ ...pages, [list]: value })}#${PAYMENT_ISSUE_ANCHORS[list]}`
        }
      />
    </section>
  );
}

function TableFrame({ minWidth, children }: { minWidth: string; children: React.ReactNode }) {
  return (
    <div className="relative overflow-x-auto rounded-xl bg-card ring-1 ring-foreground/10">
      <table className={cn('w-full text-sm', minWidth)}>{children}</table>
    </div>
  );
}

function StuckOrdersTable({ rows }: { rows: StuckOrderRow[] }) {
  return (
    <TableFrame minWidth="min-w-[60rem]">
      <thead className="text-left text-muted-foreground">
        <tr className="border-b">
          <th className={HEAD_CELL}>주문 시각</th>
          <th className={HEAD_CELL}>상태</th>
          <th className={HEAD_CELL}>결제 번호</th>
          <th className={HEAD_CELL}>손님</th>
          <th className={HEAD_CELL}>샵 · 매물</th>
          <th className={cn(HEAD_CELL, 'text-right')}>결제액</th>
          <th className={HEAD_CELL}>마지막 확인</th>
          <th className={HEAD_CELL}>
            <span className="sr-only">처리</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => {
          const failure = labelFailureCode(row.failureCode);
          return (
            <tr key={row.orderId} className="border-b last:border-0">
              <td className={cn(CELL, 'whitespace-nowrap')}>{formatKstDateTime(row.createdAt)}</td>
              <td className={cn(CELL, 'whitespace-nowrap')}>
                {STUCK_ORDER_LABELS[row.status]}
                {failure ? <span className="block text-xs text-destructive">{failure}</span> : null}
              </td>
              <td className={cn(CELL, 'font-mono text-xs break-all')}>{row.paymentId}</td>
              <td className={CELL}>
                <Link href={`/admin/users/customers/${row.customerId}`} className="hover:underline">
                  <span className="whitespace-nowrap">{row.customerName}</span>
                </Link>
              </td>
              <td className={CELL}>
                <Link href={`/admin/shops/${row.shopId}`} className="hover:underline">
                  {row.shopName}
                </Link>
                <span className="block text-xs text-muted-foreground">
                  {formatKst(row.slotStartAt)} · {row.menuName}
                </span>
              </td>
              <td className={cn(CELL, 'text-right whitespace-nowrap')}>{formatWon(row.amount)}</td>
              <td className={cn(CELL, 'whitespace-nowrap text-muted-foreground')}>
                {row.checkedAt.getTime() > row.createdAt.getTime()
                  ? formatKstDateTime(row.checkedAt)
                  : '아직 안 봄'}
              </td>
              <td className={cn(CELL, 'text-right whitespace-nowrap')}>
                <IssueAction kind="order" targetId={row.orderId} label={row.paymentId} />
              </td>
            </tr>
          );
        })}
      </tbody>
    </TableFrame>
  );
}

function StuckCancelsTable({ rows }: { rows: StuckCancelRow[] }) {
  return (
    <TableFrame minWidth="min-w-[52rem]">
      <thead className="text-left text-muted-foreground">
        <tr className="border-b">
          <th className={HEAD_CELL}>요청 시각</th>
          <th className={HEAD_CELL}>예약번호</th>
          <th className={HEAD_CELL}>취소</th>
          <th className={HEAD_CELL}>손님 · 샵</th>
          <th className={HEAD_CELL}>결제 번호</th>
          <th className={cn(HEAD_CELL, 'text-right')}>돌려줄 금액</th>
          <th className={HEAD_CELL}>
            <span className="sr-only">처리</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.refundId} className="border-b last:border-0">
            <td className={cn(CELL, 'whitespace-nowrap')}>{formatKstDateTime(row.requestedAt)}</td>
            <td className={cn(CELL, 'whitespace-nowrap')}>
              <Link href={`/admin/reservations/${row.reservationId}`} className="hover:underline">
                {formatReservationCode(row.reservationCode)}
              </Link>
            </td>
            <td className={cn(CELL, 'whitespace-nowrap')}>{labelRefundReason(row.reason)}</td>
            <td className={CELL}>
              <span className="whitespace-nowrap">{row.customerName}</span>
              <span className="block text-xs text-muted-foreground">{row.shopName}</span>
            </td>
            <td className={cn(CELL, 'font-mono text-xs break-all')}>{row.paymentId}</td>
            <td className={cn(CELL, 'text-right whitespace-nowrap')}>
              {formatWon(row.refundAmount)}
            </td>
            <td className={cn(CELL, 'text-right whitespace-nowrap')}>
              <IssueAction
                kind="cancel"
                targetId={row.reservationId}
                label={formatReservationCode(row.reservationCode)}
              />
            </td>
          </tr>
        ))}
      </tbody>
    </TableFrame>
  );
}

function RefundReviewsTable({ rows }: { rows: RefundReviewRow[] }) {
  return (
    <TableFrame minWidth="min-w-[60rem]">
      <thead className="text-left text-muted-foreground">
        <tr className="border-b">
          <th className={HEAD_CELL}>환불 시각</th>
          <th className={HEAD_CELL}>예약번호</th>
          <th className={HEAD_CELL}>환불</th>
          <th className={HEAD_CELL}>손님 · 샵</th>
          <th className={HEAD_CELL}>결제 번호</th>
          <th className={cn(HEAD_CELL, 'text-right')}>돌려준 금액</th>
          <th className={HEAD_CELL}>확인할 것</th>
          <th className={HEAD_CELL}>
            <span className="sr-only">처리</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.refundId} className="border-b last:border-0">
            <td className={cn(CELL, 'whitespace-nowrap')}>
              {row.processedAt ? formatKstDateTime(row.processedAt) : '-'}
            </td>
            <td className={cn(CELL, 'whitespace-nowrap')}>
              {row.reservationId && row.reservationCode ? (
                <Link href={`/admin/reservations/${row.reservationId}`} className="hover:underline">
                  {formatReservationCode(row.reservationCode)}
                </Link>
              ) : (
                <span className="text-muted-foreground">예약 전</span>
              )}
            </td>
            <td className={cn(CELL, 'whitespace-nowrap')}>{labelRefundReason(row.reason)}</td>
            <td className={CELL}>
              <span className="whitespace-nowrap">{row.customerName}</span>
              <span className="block text-xs text-muted-foreground">{row.shopName}</span>
            </td>
            <td className={cn(CELL, 'font-mono text-xs break-all')}>{row.paymentId}</td>
            <td className={cn(CELL, 'text-right whitespace-nowrap')}>
              {formatWon(row.refundAmount)}
            </td>
            <td className={cn(CELL, 'min-w-48')}>{row.reviewReason}</td>
            <td className={cn(CELL, 'text-right whitespace-nowrap')}>
              <IssueAction
                kind="review"
                targetId={row.refundId}
                label={row.reservationCode ?? row.paymentId}
              />
            </td>
          </tr>
        ))}
      </tbody>
    </TableFrame>
  );
}

function ListSkeleton() {
  return (
    <div className="flex flex-col gap-8">
      {[0, 1, 2].map((index) => (
        <div key={index} className="flex flex-col gap-3">
          <Skeleton className="h-5 w-48" />
          <Skeleton className="h-24 w-full rounded-xl" />
        </div>
      ))}
    </div>
  );
}
