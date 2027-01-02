// 포트원 결제와 맞춰 볼 우리 기록 읽기와, 금액이 다른 환불 표시 (#1088 12/25 nnoinn). 서버에서만 부른다.

import 'server-only';

import { and, eq, gt, inArray, isNull, lte } from 'drizzle-orm';

import type { getDb } from '@/db';
import { orders, refunds, reservations } from '@/db/schema';

import type { PaymentRecord } from './reconcile-rules';

type Db = ReturnType<typeof getDb>;

/** 결제 번호마다 우리 주문·예약·환불 기록. 우리 주문이 없는 번호는 빠진다 */
export async function readPaymentRecords(
  db: Pick<Db, 'select'>,
  paymentIds: string[],
): Promise<Map<string, PaymentRecord>> {
  if (paymentIds.length === 0) return new Map();
  const rows = await db
    .select({
      orderId: orders.id,
      paymentId: orders.paymentId,
      orderStatus: orders.status,
      reservationStatus: reservations.status,
    })
    .from(orders)
    .leftJoin(reservations, eq(reservations.orderId, orders.id))
    .where(inArray(orders.paymentId, paymentIds));
  const refundRows =
    rows.length === 0
      ? []
      : await db
          .select({
            orderId: refunds.orderId,
            refund: {
              refundId: refunds.id,
              status: refunds.status,
              amount: refunds.refundAmount,
              processedAt: refunds.processedAt,
              reviewReason: refunds.reviewReason,
            },
          })
          .from(refunds)
          .where(
            inArray(
              refunds.orderId,
              rows.map((row) => row.orderId),
            ),
          );
  const refundsByOrder = Map.groupBy(refundRows, (row) => row.orderId);
  return new Map(
    rows.map((row) => [
      row.paymentId,
      {
        orderStatus: row.orderStatus,
        reservationStatus: row.reservationStatus,
        refunds: (refundsByOrder.get(row.orderId) ?? []).map(({ refund }) => refund),
      } as PaymentRecord,
    ]),
  );
}

/** 돈을 돌려줬다고 이 기간에 기록한 결제 번호. 포트원에 취소가 없으면 포트원 목록에 나오지 않을 수 있어서 우리 기록에서 찾는다 */
export async function readRefundedPaymentIds(
  db: Pick<Db, 'selectDistinct'>,
  range: { from: Date; until: Date },
): Promise<string[]> {
  const rows = await db
    .selectDistinct({ paymentId: orders.paymentId })
    .from(refunds)
    .innerJoin(orders, eq(orders.id, refunds.orderId))
    .where(
      and(
        eq(refunds.status, 'done'),
        gt(refunds.refundAmount, 0),
        gt(refunds.processedAt, range.from),
        lte(refunds.processedAt, range.until),
      ),
    );
  return rows.map((row) => row.paymentId);
}

/** 환불 기록에 운영자가 확인할 이유를 남긴다. 이미 이유가 있으면 바꾸지 않고 false */
export async function markRefundForReview(
  db: Pick<Db, 'update'>,
  refundId: string,
  reviewReason: string,
): Promise<boolean> {
  const marked = await db
    .update(refunds)
    .set({ reviewReason })
    .where(and(eq(refunds.id, refundId), isNull(refunds.reviewReason)))
    .returning({ id: refunds.id });
  return marked.length > 0;
}
