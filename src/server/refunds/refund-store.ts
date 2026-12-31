// 예약 취소의 DB 읽기·저장 (연결 #9, W14, 합의 후 취소 X-208 #320, 원장님 귀책 취소 X-207 #419). 서버에서만 부른다.
// 고객 취소(customer_cancel)·합의 후 취소(agreed_cancel)·원장님 귀책 취소(owner_fault)는 같은 방식이다: 포트원을 부르기 전에 진행 중(requested) 기록을 남기고,
// 환불이 끝나면 예약·매물을 '취소'로 바꾸며 기록을 끝낸다. 한 예약에 취소 환불 기록은 하나다(refunds_cancel_unique, 원장님 귀책 취소 포함).

import 'server-only';

import { and, asc, eq, inArray, lt, type SQL, sql } from 'drizzle-orm';

import { getDb } from '@/db';
import {
  type CancelActor,
  orders,
  refunds,
  type RefundBand,
  type ReservationStatus,
  reservations,
  slots,
} from '@/db/schema';
import { bookingAmountOf } from '@/server/payments/amount';
import { reopenSameTimeAfterCancel } from '@/server/slots/same-time';

import { closeOptionRefundRequests } from './option-refund-request-store';

type DbReader = Pick<ReturnType<typeof getDb>, 'select'>;
type DbWriter = Pick<ReturnType<typeof getDb>, 'insert'>;
/** 취소를 마무리하는 쪽: 같은 시간 매물을 다시 열 때 읽고 샵 줄을 잠근다(S-110) */
type CancelWriter = Pick<ReturnType<typeof getDb>, 'insert' | 'update' | 'select' | 'execute'>;

/**
 * 한 예약에 하나뿐인 취소 환불 기록(고객 취소·합의 후 취소·원장님 귀책 취소). unique 인덱스 refunds_cancel_unique의 조건과
 * 글자까지 같아야 ON CONFLICT가 그 인덱스를 찾는다(#320, #419). 원장님 귀책 취소 환불이 먼저 있으면 고객 취소·합의 후 취소는 넣지 않는다
 */
const CANCEL_REFUND = sql`reason in ('customer_cancel', 'agreed_cancel', 'owner_fault')`;

/** 진행 중 기록을 남기는 취소 환불 이유: 고객 취소 / 합의 후 취소 / 원장님 귀책 취소(#419) */
export const CANCEL_REFUND_REASONS = ['customer_cancel', 'agreed_cancel', 'owner_fault'] as const;
export type CancelRefundReason = (typeof CANCEL_REFUND_REASONS)[number];

/** 취소 환불 이유별로 예약에 남기는 취소한 쪽 */
const CANCEL_ACTOR_OF: Record<CancelRefundReason, CancelActor> = {
  customer_cancel: 'customer',
  agreed_cancel: 'agreed',
  owner_fault: 'owner_fault',
};

export type CancelTarget = {
  reservationId: string;
  orderId: string;
  slotId: string;
  /** 포트원 결제 번호(orders.payment_id) */
  paymentId: string;
  /** 실제 결제액(orders.amount) */
  paidAmount: number;
  /**
   * 이미 돌려준 금액(이 주문의 끝난 환불 합계). 방문 처리 때 뺀 옵션이나 신청한 옵션(S-111)을 돌려준 예약을 시작한 뒤에
   * 원장님 사정 취소로 바꿀 때만 0보다 크다(A-104). 시작 전에 하는 취소는 앞선 환불이 없다
   */
  refundedAmount: number;
  startAt: Date;
};

/** 포트원을 부르기 전에 저장해 둔 취소. 다시 처리할 때는 새로 계산하지 않고 이 값을 쓴다 */
export type RequestedCancel = {
  reason: CancelRefundReason;
  /** 고객 취소의 위약금 구간. 합의 후 취소는 구간이 없어서 null */
  band: RefundBand | null;
  penaltyRate: number;
  refundAmount: number;
  penaltyAmount: number;
  requestedAt: Date;
};

export type RefundTarget = CancelTarget & {
  /** 예약한 때. 그 뒤의 점검으로 취소할 수 없던 시간만큼 위약금 구간을 늦춘다(A-117) */
  bookedAt: Date;
  status: ReservationStatus;
  /**
   * 예약 금액(판매가 + 고른 옵션, 쿠폰 적용 전, S-111). 원장님 기준 금액 계산에 쓴다.
   * 취소는 방문 처리 전에만 하므로 방문 처리 때 뺀 옵션은 넣지 않는다(방문 완료 예약도 결제액보다 작아지지 않는다)
   */
  bookingAmount: number;
  couponAmount: number;
  /** 진행 중인 취소(고객 취소 또는 합의 후 취소). 없으면 null */
  requested: RequestedCancel | null;
  /** 예약 무효(A-108)가 진행 중이다. 그동안 취소·웹훅은 시작하지 않고 무효 흐름이 끝내기를 기다린다 */
  voidInProgress: boolean;
};

/** 진행 중으로 남은 취소 하나 */
export type CancelRequest = CancelTarget & RequestedCancel;

/** 이 주문의 끝난 환불 합계. orders를 조인한 쿼리에서 쓴다 */
const refundedAmount = sql<number>`coalesce((select sum(r.refund_amount) from ${refunds} r where r.order_id = ${orders.id} and r.status = 'done'), 0)::int`;

/**
 * 취소로 바꿀 수 있는 예약 상태. 고객 취소·합의 후 취소는 방문·노쇼 처리 전(예정)만이다.
 * 원장님 사정 취소는 이의제기로 시작한 뒤에 확인되면 방문·노쇼로 처리된 예약(이용 완료)도 바꾼다(A-104). 방문·노쇼 기록은 남긴다
 */
const CANCELLABLE_STATUSES: Record<CancelRefundReason, readonly ReservationStatus[]> = {
  customer_cancel: ['confirmed'],
  agreed_cancel: ['confirmed'],
  owner_fault: ['confirmed', 'completed'],
};

/** 이 고객의 예약만. 없거나 남의 예약이면 null */
export async function readRefundTarget(
  reservationId: string,
  customerId: string,
  db: DbReader = getDb(),
): Promise<RefundTarget | null> {
  return readTargetWhere(
    db,
    and(eq(reservations.id, reservationId), eq(reservations.customerId, customerId)),
  );
}

/** 이 샵의 예약만(원장님 귀책 취소, #419). 없거나 남의 샵 예약이면 null */
export async function readRefundTargetForShop(
  reservationId: string,
  shopId: string,
  db: DbReader = getDb(),
): Promise<RefundTarget | null> {
  return readTargetWhere(db, and(eq(reservations.id, reservationId), eq(slots.shopId, shopId)));
}

/** 예약 하나(운영자 대신 처리, #373 ③-2). 권한은 부른 쪽이 확인한다. 없으면 null */
export async function readRefundTargetById(
  reservationId: string,
  db: DbReader = getDb(),
): Promise<RefundTarget | null> {
  return readTargetWhere(db, eq(reservations.id, reservationId));
}

/** 주문의 예약. 웹훅처럼 고객 없이 볼 때 쓴다. 예약이 없으면 null */
export async function readRefundTargetByOrder(
  db: DbReader,
  orderId: string,
): Promise<RefundTarget | null> {
  return readTargetWhere(db, eq(reservations.orderId, orderId));
}

async function readTargetWhere(db: DbReader, where: SQL | undefined): Promise<RefundTarget | null> {
  const [row] = await db
    .select({
      reservationId: reservations.id,
      orderId: reservations.orderId,
      slotId: reservations.slotId,
      paymentId: orders.paymentId,
      status: reservations.status,
      paidAmount: orders.amount,
      refundedAmount,
      salePrice: orders.salePrice,
      optionsAmount: orders.optionsAmount,
      couponAmount: orders.couponAmount,
      startAt: slots.startAt,
      bookedAt: reservations.createdAt,
      requestedReason: refunds.reason,
      requestedBand: refunds.band,
      requestedRate: refunds.penaltyRate,
      requestedRefund: refunds.refundAmount,
      requestedPenalty: refunds.penaltyAmount,
      requestedAt: refunds.createdAt,
      voidInProgress: sql<boolean>`exists (select 1 from ${refunds} v where v.reservation_id = ${reservations.id} and v.reason = 'void' and v.status = 'requested')`,
    })
    .from(reservations)
    .innerJoin(orders, eq(orders.id, reservations.orderId))
    .innerJoin(slots, eq(slots.id, reservations.slotId))
    .leftJoin(
      refunds,
      and(
        eq(refunds.reservationId, reservations.id),
        inArray(refunds.reason, CANCEL_REFUND_REASONS),
        eq(refunds.status, 'requested'),
      ),
    )
    .where(where)
    .limit(1);
  if (!row) return null;
  const {
    requestedReason,
    requestedBand,
    requestedRate,
    requestedRefund,
    requestedPenalty,
    requestedAt,
    salePrice,
    optionsAmount,
    ...target
  } = row;
  return {
    ...target,
    bookingAmount: bookingAmountOf({ salePrice, optionsAmount }),
    // DB의 check 제약이 3가지 상태만 허용한다
    status: target.status as ReservationStatus,
    requested:
      requestedAt !== null &&
      requestedReason !== null &&
      requestedRate !== null &&
      requestedRefund !== null &&
      requestedPenalty !== null
        ? {
            // 조인 조건이 취소 환불 이유만 고른다
            reason: requestedReason as CancelRefundReason,
            band: requestedBand as RefundBand | null,
            penaltyRate: requestedRate,
            refundAmount: requestedRefund,
            penaltyAmount: requestedPenalty,
            requestedAt,
          }
        : null,
  };
}

/**
 * 포트원을 부르기 전에 취소(고객 취소·합의 후 취소)를 진행 중(requested)으로 저장한다. 중간에 멈춰도 정리 작업이 이 기록을 보고 마무리한다.
 * 그 예약에 취소 환불 기록이 이미 있거나(동시에 누름, 고객 취소와 합의 후 취소가 겹침) 다른 환불이 진행 중이면(예약 무효, 진행 중 환불은 예약당 하나)
 * 넣지 않고 false
 */
export async function requestCancelRefund(
  db: DbWriter,
  input: {
    reservationId: string;
    orderId: string;
    /** 운영자가 시작한 취소면 그 운영자 */
    processedBy?: string;
  } & RequestedCancel,
): Promise<boolean> {
  const inserted = await db
    .insert(refunds)
    .values({
      orderId: input.orderId,
      reservationId: input.reservationId,
      reason: input.reason,
      status: 'requested',
      band: input.band,
      penaltyRate: input.penaltyRate,
      refundAmount: input.refundAmount,
      penaltyAmount: input.penaltyAmount,
      processedBy: input.processedBy,
      createdAt: input.requestedAt,
    })
    // 대상을 정하지 않아서 refunds_cancel_unique와 refunds_requested_unique 어느 쪽에 걸려도 넣지 않는다
    .onConflictDoNothing()
    .returning({ id: refunds.id });
  return inserted.length > 0;
}

/** 진행 중 표시를 지운다(돌려준 돈이 없을 때). 고객이 다시 취소·동의할 수 있고, 그때는 새로 계산한다. 끝난 기록은 지우지 않는다 */
export async function clearRequestedCancel(
  db: Pick<ReturnType<typeof getDb>, 'delete'>,
  reservationId: string,
): Promise<boolean> {
  const cleared = await db
    .delete(refunds)
    .where(
      and(
        eq(refunds.reservationId, reservationId),
        inArray(refunds.reason, CANCEL_REFUND_REASONS),
        eq(refunds.status, 'requested'),
      ),
    )
    .returning({ id: refunds.id });
  return cleared.length > 0;
}

/**
 * 환불이 끝난 취소(고객 취소·합의 후 취소·원장님 귀책 취소)를 기록한다. 트랜잭션 안에서 부른다. 취소한 쪽은 고객 취소 customer,
 * 합의 후 취소 agreed, 원장님 귀책 취소 owner_fault. 원장님 귀책 취소의 쿠폰·패널티는 owner-fault-store가 같은 트랜잭션에서 남긴다.
 * 예약이 아직 취소되지 않았을 때만(CANCELLABLE_STATUSES) 바꿔서, 동시에 두 번 불러도 환불 기록은 한 줄이다. 먼저 기록한 요청이 있으면 false.
 * 진행 중 기록이 그 사이 지워졌어도 돈은 이미 돌아갔으므로 새로 넣는다.
 * 쓴 쿠폰은 돌려주지 않는다(C-407). 원장님 알림(W16)과 정산 내역(W15)은 여기서 만들지 않는다
 */
export async function finishCancelRecord(
  tx: CancelWriter,
  input: {
    reason: CancelRefundReason;
    reservationId: string;
    orderId: string;
    slotId: string;
    band: RefundBand | null;
    penaltyRate: number;
    refundAmount: number;
    penaltyAmount: number;
    /** 포트원 취소 번호. 포트원을 부르지 않았으면 null(돌려줄 돈이 없거나 시드·시나리오 주문) */
    pgCancellationId: string | null;
    /** 운영자 확인이 필요한 이유. 없으면 null */
    reviewReason: string | null;
    hoursBeforeStart: number;
    /** 고객이 취소한 시각 */
    requestedAt: Date;
    /** 환불 처리를 기록하는 시각 */
    now: Date;
  },
): Promise<boolean> {
  const [cancelled] = await tx
    .update(reservations)
    .set({
      status: 'cancelled',
      cancelledAt: input.requestedAt,
      cancelActor: CANCEL_ACTOR_OF[input.reason],
      hoursBeforeStartAtCancel: input.hoursBeforeStart,
    })
    .where(
      and(
        eq(reservations.id, input.reservationId),
        inArray(reservations.status, CANCELLABLE_STATUSES[input.reason]),
      ),
    )
    .returning({ id: reservations.id });
  if (!cancelled) return false;

  await tx.update(slots).set({ status: 'cancelled' }).where(eq(slots.id, input.slotId));
  // 답을 기다리던 옵션 환불 신청(S-111 ③)은 닫는다. 닫지 않으면 이미 끝난 예약의 신청이 운영자에게 넘어간다(#844)
  await closeOptionRefundRequests(tx, input.reservationId);
  // 같이 마감된 같은 시간 매물(S-110)은 손님 취소·합의 후 취소면 저절로 다시 연다.
  // 원장님 사정 취소는 원장님이 그 시간에 못 해서 취소했을 수 있어 열지 않고, 원장님이 [다시 열기]를 누를 때 연다(#615 6번)
  if (input.reason !== 'owner_fault') {
    await reopenSameTimeAfterCancel(tx, {
      reservationId: input.reservationId,
      slotId: input.slotId,
      now: input.now,
    });
  }
  const done = {
    status: 'done',
    band: input.band,
    penaltyRate: input.penaltyRate,
    refundAmount: input.refundAmount,
    penaltyAmount: input.penaltyAmount,
    pgCancellationId: input.pgCancellationId,
    reviewReason: input.reviewReason,
    processedAt: input.now,
  };
  await tx
    .insert(refunds)
    .values({
      orderId: input.orderId,
      reservationId: input.reservationId,
      reason: input.reason,
      createdAt: input.requestedAt,
      ...done,
    })
    .onConflictDoUpdate({
      target: refunds.reservationId,
      targetWhere: CANCEL_REFUND,
      set: done,
      // 같은 이유의 기록만 끝낸다(다른 이유의 취소 환불 기록을 서로의 값으로 덮지 않는다)
      setWhere: sql`${refunds.reason} = ${input.reason}`,
    });
  if (input.pgCancellationId) {
    await tx
      .update(orders)
      .set({ pgStatus: input.penaltyAmount > 0 ? 'PARTIAL_CANCELLED' : 'CANCELLED' })
      .where(eq(orders.id, input.orderId));
  }
  return true;
}

/**
 * 앱을 거치지 않은 취소(포트원 콘솔 등)를 운영자 취소로 기록한다(11/8 nnoinn, #248). 예정 예약일 때만 바꾸고 아니면 false.
 * 위약금 구간은 계산하지 않고 실제 돌려준 금액으로 남긴다. 예정 → 취소로 바꾼 쪽만 기록을 넣으므로
 * 같은 예약에 운영자 취소 기록이 두 번 생기지 않는다(웹훅이 다시 와도 예약이 이미 '취소'라 넘어간다)
 */
export async function finishAdminCancel(
  tx: CancelWriter,
  input: {
    reservationId: string;
    orderId: string;
    slotId: string;
    paidAmount: number;
    refundAmount: number;
    pgCancellationId: string | null;
    reviewReason: string | null;
    hoursBeforeStart: number;
    now: Date;
  },
): Promise<boolean> {
  const [cancelled] = await tx
    .update(reservations)
    .set({
      status: 'cancelled',
      cancelledAt: input.now,
      cancelActor: 'admin',
      hoursBeforeStartAtCancel: input.hoursBeforeStart,
    })
    .where(and(eq(reservations.id, input.reservationId), eq(reservations.status, 'confirmed')))
    .returning({ id: reservations.id });
  if (!cancelled) return false;

  await tx.update(slots).set({ status: 'cancelled' }).where(eq(slots.id, input.slotId));
  // 답을 기다리던 옵션 환불 신청(S-111 ③)은 닫는다. 닫지 않으면 이미 끝난 예약의 신청이 운영자에게 넘어간다(#844)
  await closeOptionRefundRequests(tx, input.reservationId);
  // 앱을 거치지 않은 운영자 취소도 같이 마감된 같은 시간 매물을 다시 연다(S-110)
  await reopenSameTimeAfterCancel(tx, {
    reservationId: input.reservationId,
    slotId: input.slotId,
    now: input.now,
  });
  await tx.insert(refunds).values({
    orderId: input.orderId,
    reservationId: input.reservationId,
    reason: 'admin_exception',
    status: 'done',
    band: null,
    penaltyRate: 0,
    refundAmount: input.refundAmount,
    // 돌려주지 않은 나머지. 일부만 돌려줬을 때의 처리는 이의제기·정산(W15)에서 정한다
    penaltyAmount: input.paidAmount - input.refundAmount,
    pgCancellationId: input.pgCancellationId,
    reviewReason: input.reviewReason,
    processedAt: input.now,
    createdAt: input.now,
  });
  await tx
    .update(orders)
    .set({ pgStatus: input.refundAmount < input.paidAmount ? 'PARTIAL_CANCELLED' : 'CANCELLED' })
    .where(eq(orders.id, input.orderId));
  return true;
}

/** 정리 작업이 볼 오래된 진행 중 취소(고객 취소·합의 후 취소). 오래된 것부터 */
export async function readStaleCancels(
  db: DbReader,
  input: {
    requestedBefore: Date;
    limit: number;
    /** 오래된 순서에서 앞의 몇 건을 건너뛸지. 정리 작업의 차례(sweep-turn.ts) */
    offset?: number;
    /** 이 예약의 취소만 본다(운영자 [다시 시도], #373 ①) */
    reservationId?: string;
  },
): Promise<CancelRequest[]> {
  const rows = await db
    .select({
      reservationId: reservations.id,
      orderId: reservations.orderId,
      slotId: reservations.slotId,
      paymentId: orders.paymentId,
      paidAmount: orders.amount,
      refundedAmount,
      startAt: slots.startAt,
      reason: refunds.reason,
      band: refunds.band,
      penaltyRate: refunds.penaltyRate,
      refundAmount: refunds.refundAmount,
      penaltyAmount: refunds.penaltyAmount,
      requestedAt: refunds.createdAt,
    })
    .from(refunds)
    .innerJoin(reservations, eq(reservations.id, refunds.reservationId))
    .innerJoin(orders, eq(orders.id, reservations.orderId))
    .innerJoin(slots, eq(slots.id, reservations.slotId))
    .where(
      and(
        inArray(refunds.reason, CANCEL_REFUND_REASONS),
        eq(refunds.status, 'requested'),
        lt(refunds.createdAt, input.requestedBefore),
        input.reservationId ? eq(reservations.id, input.reservationId) : undefined,
      ),
    )
    .orderBy(asc(refunds.createdAt), asc(refunds.id))
    .limit(input.limit)
    .offset(input.offset ?? 0);
  // 조건이 취소 환불 이유만 고른다
  return rows.map((row) => ({
    ...row,
    reason: row.reason as CancelRefundReason,
    band: row.band as RefundBand | null,
  }));
}
