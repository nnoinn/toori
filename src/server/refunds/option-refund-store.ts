// 하지 않은 옵션 돌려주기(S-111 ②, #659)의 DB 읽기·저장. 서버에서만 부른다.
// 방문 처리(recordVisitInTx)가 뺀 옵션과 진행 중(requested, reason option_skipped) 기록을 같은 트랜잭션에서 남긴다.
// 여기는 그 기록을 읽어 포트원에 보낼 값을 만들고, 환불이 끝나면 기록을 끝낸다. 예약은 이미 '이용 완료'라 바꾸지 않는다.
// 방문 처리 때 뺀 옵션 환불은 예약 하나에 하나(refunds_option_skipped_unique), 손님 신청(S-111 ③)으로 돌려준 옵션 환불은
// 신청 하나에 하나(refunds_option_request_unique, option_request_id)다. 한 예약에 둘 다 있을 수 있어 신청 id로 가른다.

import 'server-only';

import { and, eq, inArray, isNull, lt, type SQL, sql } from 'drizzle-orm';

import type { getDb } from '@/db';
import { optionRefundRequestItems, orders, refunds, reservations } from '@/db/schema';

type Db = ReturnType<typeof getDb>;
type DbReader = Pick<Db, 'select'>;

/** 진행 중인 옵션 환불 하나와 포트원에 보낼 값 */
export type OptionRefundTarget = {
  reservationId: string;
  orderId: string;
  /** 포트원 결제 번호(orders.payment_id) */
  paymentId: string;
  /** 실제 결제액(orders.amount) */
  paidAmount: number;
  /** 이미 돌려준 금액(이 주문의 끝난 환불 합계). 지금 취소할 수 있는 금액 = 결제액 − 이 값 */
  refundedAmount: number;
  /** 이번에 돌려줄 금액(진행 중 기록의 금액) */
  refundAmount: number;
  /** 손님 신청으로 돌려주는 환불이면 그 신청 id, 방문 처리 때 뺀 옵션 환불이면 null */
  optionRequestId: string | null;
  /** 돌려주는 옵션 이름(주문에 복사된 순서). 손님 알림에 쓴다 */
  optionNames: string[];
};

async function selectRequested(
  db: DbReader,
  where: SQL | undefined,
  limit: number,
  offset = 0,
): Promise<OptionRefundTarget[]> {
  const rows = await db
    .select({
      reservationId: reservations.id,
      orderId: orders.id,
      paymentId: orders.paymentId,
      paidAmount: orders.amount,
      refundedAmount: sql<number>`coalesce((select sum(r.refund_amount) from ${refunds} r where r.order_id = ${orders.id} and r.status = 'done'), 0)::int`,
      refundAmount: refunds.refundAmount,
      optionRequestId: refunds.optionRequestId,
      orderOptions: orders.extraOptions,
      skippedOptionIds: reservations.skippedOptionIds,
    })
    .from(refunds)
    .innerJoin(reservations, eq(reservations.id, refunds.reservationId))
    .innerJoin(orders, eq(orders.id, reservations.orderId))
    .where(and(eq(refunds.reason, 'option_skipped'), eq(refunds.status, 'requested'), where))
    .orderBy(refunds.createdAt, refunds.id)
    .limit(limit)
    .offset(offset);
  const requestIds = rows.flatMap((row) => (row.optionRequestId ? [row.optionRequestId] : []));
  const requestItems =
    requestIds.length === 0
      ? []
      : await db
          .select({
            requestId: optionRefundRequestItems.requestId,
            optionId: optionRefundRequestItems.optionId,
          })
          .from(optionRefundRequestItems)
          .where(
            and(
              inArray(optionRefundRequestItems.requestId, requestIds),
              eq(optionRefundRequestItems.result, 'refunded'),
            ),
          );
  return rows.map(({ orderOptions, skippedOptionIds, ...row }) => {
    // 신청 환불은 그 신청에서 돌려주기로 한 옵션, 방문 처리 환불은 예약의 뺀 옵션이다. 방문 처리 환불이 진행 중이면 원장님이
    // 신청에 답할 수 없어서(REFUND_IN_PROGRESS) 그동안 뺀 옵션에 신청 옵션이 더해지지 않는다
    const optionIds = new Set(
      row.optionRequestId
        ? requestItems
            .filter((item) => item.requestId === row.optionRequestId)
            .map((item) => item.optionId)
        : skippedOptionIds,
    );
    return {
      ...row,
      optionNames: orderOptions
        .filter((option) => optionIds.has(option.id))
        .map((option) => option.name),
    };
  });
}

/** 이 예약의 방문 처리 때 뺀 옵션의 진행 중 환불. 없으면(돌려줄 돈이 없었거나 이미 끝남) null */
export async function readOptionRefund(
  db: DbReader,
  reservationId: string,
): Promise<OptionRefundTarget | null> {
  const [target] = await selectRequested(
    db,
    and(eq(refunds.reservationId, reservationId), isNull(refunds.optionRequestId)),
    1,
  );
  return target ?? null;
}

/** 손님 신청 하나로 돌려주는 진행 중 옵션 환불. 없으면(돌려줄 돈이 없었거나 이미 끝남) null */
export async function readOptionRequestRefund(
  db: DbReader,
  requestId: string,
): Promise<OptionRefundTarget | null> {
  const [target] = await selectRequested(db, eq(refunds.optionRequestId, requestId), 1);
  return target ?? null;
}

/**
 * requestedBefore보다 먼저 시작해서 아직 진행 중인 옵션 환불(오래된 것부터). 정리 작업이 마무리한다.
 * reservationId를 주면 그 예약 것만 본다(운영자 결제 문제 화면의 [다시 시도]). offset은 앞의 몇 건을 건너뛸지(sweep-turn.ts)
 */
export async function readStaleOptionRefunds(
  db: DbReader,
  input: { requestedBefore: Date; limit: number; offset?: number; reservationId?: string },
): Promise<OptionRefundTarget[]> {
  return selectRequested(
    db,
    and(
      lt(refunds.createdAt, input.requestedBefore),
      input.reservationId ? eq(refunds.reservationId, input.reservationId) : undefined,
    ),
    input.limit,
    input.offset,
  );
}

/**
 * 옵션 환불 하나를 끝낸다(한 트랜잭션에서 부른다). 진행 중 기록이 없으면(다른 쪽이 먼저 끝냄) false.
 * 포트원이 돌려준 금액이 계산과 다르면 reviewReason을 남겨 운영자 결제 문제 화면의 '금액 확인'에 보이게 한다
 */
export async function finishOptionRefund(
  tx: Pick<Db, 'update'>,
  input: {
    reservationId: string;
    orderId: string;
    /** 손님 신청 환불이면 그 신청 id. 비우면 방문 처리 때 뺀 옵션 환불이다 */
    optionRequestId?: string | null;
    /** 실제로 돌려준 금액 */
    refundAmount: number;
    /** 이 환불까지 더해 결제액을 모두 돌려줬는지. 포트원 상태 기록(orders.pg_status)에 쓴다 */
    fullyRefunded: boolean;
    /** 포트원 취소 번호. 포트원을 부르지 않았으면 null */
    pgCancellationId: string | null;
    reviewReason: string | null;
    now: Date;
  },
): Promise<boolean> {
  const finished = await tx
    .update(refunds)
    .set({
      status: 'done',
      refundAmount: input.refundAmount,
      pgCancellationId: input.pgCancellationId,
      reviewReason: input.reviewReason,
      processedAt: input.now,
    })
    .where(
      and(
        eq(refunds.reservationId, input.reservationId),
        eq(refunds.reason, 'option_skipped'),
        eq(refunds.status, 'requested'),
        input.optionRequestId
          ? eq(refunds.optionRequestId, input.optionRequestId)
          : isNull(refunds.optionRequestId),
      ),
    )
    .returning({ id: refunds.id });
  if (finished.length === 0) return false;
  if (input.pgCancellationId) {
    await tx
      .update(orders)
      .set({ pgStatus: input.fullyRefunded ? 'CANCELLED' : 'PARTIAL_CANCELLED' })
      .where(eq(orders.id, input.orderId));
  }
  return true;
}
