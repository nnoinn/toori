// 받지 않은 옵션 환불 신청(S-111 ③, #825)의 DB 읽기·저장. 서버에서만 부른다.
// 내 예약·내 샵 예약인지와 신청할 수 있는지는 option-refund-request.ts와 rules가 본다.
// 신청은 예약 줄을 잠근 트랜잭션에서 넣어서, 같은 예약에 두 신청이 동시에 들어와도 하나만 들어간다(답을 기다리는 신청은 하나, open_unique).
// 답하기(원장님 답·방문 완료 창)도 예약 줄을 잠근 트랜잭션에서 한다. 답하기·넘기기·닫기는 모두 지금 상태를 조건으로 바꿔서,
// 같은 순간에 겹쳐도 먼저 저장한 쪽만 남는다.

import 'server-only';

import { and, asc, desc, eq, inArray, lte, sql } from 'drizzle-orm';

import type { getDb } from '@/db';
import {
  optionRefundRequestItems,
  optionRefundRequests,
  orders,
  refunds,
  reservations,
  slots,
} from '@/db/schema';
import type { ReservationStatus, VisitResult } from '@/db/schema/payments';
import type { OptionRefundItemResult, OptionRefundRequestStatus } from '@/db/schema/refunds';

import type { OptionRefundRequestTarget } from './option-refund-request-rules';

type Db = ReturnType<typeof getDb>;
type DbReader = Pick<Db, 'select'>;

/** 신청 규칙 값과 누구 예약인지 */
export type OptionRefundRequestTargetRow = OptionRefundRequestTarget & {
  reservationId: string;
  customerId: string;
  shopId: string;
  /** 그 매물의 디자이너('정하지 않음'이면 null). 디자이너 계정이 다룰 수 있는 예약인지 본다(S-415) */
  designerId: string | null;
};

/** 저장된 신청 한 건과 옵션마다의 결과 */
export type OptionRefundRequestRow = {
  id: string;
  status: OptionRefundRequestStatus;
  requestedAt: Date;
  answerDueAt: Date;
  /** 운영자 확인으로 넘긴 시각. 넘기지 않았으면 null */
  escalatedAt: Date | null;
  answeredAt: Date | null;
  /** 운영자가 대신 답했는지. 원장님은 넘어간 뒤에 답할 수 없어서, 넘긴 시각이 있는 답은 운영자가 한 것이다 */
  answeredByAdmin: boolean;
  rejectReason: string | null;
  items: { optionId: string; result: OptionRefundItemResult | null }[];
};

/** 예약 하나의 신청 규칙 값. 없으면 null. lock이면 예약 줄을 잠근다(트랜잭션 안에서) */
export async function readOptionRefundRequestTarget(
  db: DbReader,
  reservationId: string,
  { lock = false }: { lock?: boolean } = {},
): Promise<OptionRefundRequestTargetRow | null> {
  const query = db
    .select({
      reservationId: reservations.id,
      customerId: reservations.customerId,
      shopId: slots.shopId,
      designerId:
        (globalThis as { __mutant?: string }).__mutant === 'refund-designer-null'
          ? sql<string | null>`null`
          : slots.designerId,
      status: reservations.status,
      visitResult: reservations.visitResult,
      startAt: slots.startAt,
      visitRecordedAt: reservations.visitRecordedAt,
      cancelledAt: reservations.cancelledAt,
      voidedAt: reservations.voidedAt,
      orderOptions: orders.extraOptions,
      refundedOptionIds: reservations.skippedOptionIds,
    })
    .from(reservations)
    .innerJoin(orders, eq(orders.id, reservations.orderId))
    .innerJoin(slots, eq(slots.id, reservations.slotId))
    .where(eq(reservations.id, reservationId));
  const [row] = lock ? await query.for('update', { of: reservations }) : await query;
  if (!row) return null;
  // DB의 check 제약이 정해진 값만 허용한다
  return {
    ...row,
    status: row.status as ReservationStatus,
    visitResult: row.visitResult as VisitResult | null,
  };
}

/** 예약의 신청 전부(가장 최근 것부터). 한 예약의 신청은 몇 건 안 돼서 모두 읽는다 */
export async function readOptionRefundRequests(
  db: DbReader,
  reservationId: string,
): Promise<OptionRefundRequestRow[]> {
  const requests = await db
    .select({
      id: optionRefundRequests.id,
      status: optionRefundRequests.status,
      requestedAt: optionRefundRequests.requestedAt,
      answerDueAt: optionRefundRequests.answerDueAt,
      escalatedAt: optionRefundRequests.escalatedAt,
      answeredAt: optionRefundRequests.answeredAt,
      rejectReason: optionRefundRequests.rejectReason,
    })
    .from(optionRefundRequests)
    .where(eq(optionRefundRequests.reservationId, reservationId))
    .orderBy(desc(optionRefundRequests.requestedAt), desc(optionRefundRequests.id));
  if (requests.length === 0) return [];
  const items = await db
    .select({
      requestId: optionRefundRequestItems.requestId,
      optionId: optionRefundRequestItems.optionId,
      result: optionRefundRequestItems.result,
    })
    .from(optionRefundRequestItems)
    .where(
      inArray(
        optionRefundRequestItems.requestId,
        requests.map((request) => request.id),
      ),
    );
  return requests.map((request) => ({
    ...request,
    status: request.status as OptionRefundRequestStatus,
    answeredByAdmin: request.answeredAt !== null && request.escalatedAt !== null,
    items: items
      .filter((item) => item.requestId === request.id)
      .map((item) => ({
        optionId: item.optionId,
        result: item.result as OptionRefundItemResult | null,
      })),
  }));
}

/** 신청을 넣는다(예약 줄을 잠근 트랜잭션 안에서). 답을 기다리는 신청이 이미 있으면 open_unique 제약이 막는다 */
export async function insertOptionRefundRequest(
  tx: Pick<Db, 'insert'>,
  input: {
    reservationId: string;
    optionIds: readonly string[];
    requestedAt: Date;
    answerDueAt: Date;
  },
): Promise<string> {
  const [request] = await tx
    .insert(optionRefundRequests)
    .values({
      reservationId: input.reservationId,
      status: 'pending',
      requestedAt: input.requestedAt,
      answerDueAt: input.answerDueAt,
    })
    .returning({ id: optionRefundRequests.id });
  await tx
    .insert(optionRefundRequestItems)
    .values(input.optionIds.map((optionId) => ({ requestId: request.id, optionId })));
  return request.id;
}

/** 답을 기다리는 신청은 예약 하나에 하나라는 제약의 이름. 넣다가 이 제약에 걸리면 REQUEST_PENDING으로 답한다 */
export const OPTION_REFUND_OPEN_UNIQUE = 'option_refund_requests_open_unique';

/**
 * 신청에 답한다(예약 줄을 잠근 트랜잭션에서): 신청은 답함, 옵션마다 돌려줌·거절. 거절이 없으면 사유는 남기지 않는다.
 * 원장님 답 기다림이 아니면(그 사이 넘어갔거나 닫힘) 바꾸지 않고 false.
 * 운영자가 대신 답하면(byAdmin) 운영자 확인인 신청도 받고, 넘기는 작업이 돌기 전이면 넘긴 시각을 같이 채운다
 */
export async function answerOptionRefundRequest(
  tx: Pick<Db, 'update'>,
  input: {
    requestId: string;
    refundedOptionIds: readonly string[];
    rejectedOptionIds: readonly string[];
    rejectReason: string | null;
    /** 답한 계정(profiles.id) */
    answeredBy: string;
    /** 운영자가 대신 답한다. 안 주면 원장님 답이다 */
    byAdmin?: boolean;
    now: Date;
  },
): Promise<boolean> {
  const answered = await tx
    .update(optionRefundRequests)
    .set({
      status: 'answered',
      answeredAt: input.now,
      answeredBy: input.answeredBy,
      rejectReason: input.rejectedOptionIds.length > 0 ? input.rejectReason : null,
      ...(input.byAdmin && {
        escalatedAt: sql`coalesce(${optionRefundRequests.escalatedAt}, ${input.now.toISOString()}::timestamptz)`,
      }),
    })
    .where(
      and(
        eq(optionRefundRequests.id, input.requestId),
        inArray(
          optionRefundRequests.status,
          input.byAdmin ? ['pending', 'admin_review'] : ['pending'],
        ),
      ),
    )
    .returning({ id: optionRefundRequests.id });
  if (answered.length === 0) return false;
  for (const [result, optionIds] of [
    ['refunded', input.refundedOptionIds],
    ['rejected', input.rejectedOptionIds],
  ] as const) {
    if (optionIds.length === 0) continue;
    await tx
      .update(optionRefundRequestItems)
      .set({ result })
      .where(
        and(
          eq(optionRefundRequestItems.requestId, input.requestId),
          inArray(optionRefundRequestItems.optionId, [...optionIds]),
        ),
      );
  }
  return true;
}

/** 원장님 답 기다림인 신청을 운영자 확인으로 넘긴다(노쇼 처리 때, 24시간 넘기기). 답 기다림이 아니면 바꾸지 않고 false */
export async function escalateOptionRefundRequest(
  tx: Pick<Db, 'update'>,
  input: { requestId: string; now: Date },
): Promise<boolean> {
  const escalated = await tx
    .update(optionRefundRequests)
    .set({ status: 'admin_review', escalatedAt: input.now })
    .where(
      and(eq(optionRefundRequests.id, input.requestId), eq(optionRefundRequests.status, 'pending')),
    )
    .returning({ id: optionRefundRequests.id });
  return escalated.length > 0;
}

/** 원장님 답 기한이 지났는데 아직 '답 기다림'인 신청. 기한이 이른 것부터(currentOptionRefundStatus와 같이 기한과 같은 시각부터) */
export async function readDueOptionRefunds(
  db: DbReader,
  input: { now: Date; limit: number },
): Promise<{ requestId: string; reservationId: string }[]> {
  return db
    .select({
      requestId: optionRefundRequests.id,
      reservationId: optionRefundRequests.reservationId,
    })
    .from(optionRefundRequests)
    .where(
      and(
        eq(optionRefundRequests.status, 'pending'),
        lte(optionRefundRequests.answerDueAt, input.now),
      ),
    )
    .orderBy(asc(optionRefundRequests.answerDueAt), asc(optionRefundRequests.id))
    .limit(input.limit);
}

/**
 * 예약이 취소·무효로 끝날 때 답을 기다리던 신청(원장님 답 기다림·운영자 확인)을 닫는다(#844 12/13 nnoinn). 예약을 끝내는 트랜잭션에서
 * 예약 줄을 바꾼 뒤 부른다: 신청·답하기도 예약 줄을 잠그므로 겹치지 않는다. 이미 답한 신청과 다른 예약의 신청은 그대로다.
 * 알림은 보내지 않는다(취소·무효 알림이 간다)
 */
export async function closeOptionRefundRequests(
  tx: Pick<Db, 'update'>,
  reservationId: string,
): Promise<void> {
  await tx
    .update(optionRefundRequests)
    .set({ status: 'closed' })
    .where(
      and(
        eq(optionRefundRequests.reservationId, reservationId),
        inArray(optionRefundRequests.status, ['pending', 'admin_review']),
      ),
    );
}

/** 돌려줄 금액을 정하는 데 필요한 결제 값 */
export type OptionRefundPayment = {
  orderId: string;
  /** 실제 결제액(orders.amount) */
  paidAmount: number;
  /** 이미 돌려준 금액(이 주문의 끝난 환불 합계) */
  refundedAmount: number;
  /** 이 주문에 진행 중(requested)인 환불이 있는지(고객 취소·무효·옵션 환불 모두) */
  refundInProgress: boolean;
};

/** 예약의 결제 값. 예약 줄을 잠근 트랜잭션에서 읽는다(다른 환불도 예약 줄을 잠근 뒤 넣는다) */
export async function readOptionRefundPayment(
  db: DbReader,
  reservationId: string,
): Promise<OptionRefundPayment | null> {
  const [row] = await db
    .select({
      orderId: orders.id,
      paidAmount: orders.amount,
      refundedAmount: sql<number>`coalesce((select sum(r.refund_amount) from ${refunds} r where r.order_id = ${orders.id} and r.status = 'done'), 0)::int`,
      refundInProgress: sql<boolean>`exists (select 1 from ${refunds} r where r.order_id = ${orders.id} and r.status = 'requested')`,
    })
    .from(reservations)
    .innerJoin(orders, eq(orders.id, reservations.orderId))
    .where(eq(reservations.id, reservationId));
  return row ?? null;
}

/**
 * 원장님이 방문 처리 뒤 돌려주기로 한 옵션을 예약의 돌려준 옵션(skipped_option_ids·금액)에 더하고, 돌려줄 돈이 있으면
 * 이 신청의 진행 중(requested) 옵션 환불 기록을 넣는다(신청 하나에 하나, refunds_option_request_unique).
 * 포트원 환불은 저장한 뒤 runOptionRequestRefund가 한다. 예약 줄을 잠근 트랜잭션에서 부른다
 */
export async function addOptionRequestRefund(
  tx: Pick<Db, 'update' | 'insert'>,
  input: {
    reservationId: string;
    orderId: string;
    requestId: string;
    /** 이번까지 더한 돌려준 옵션 전부(주문에 복사된 순서) */
    skippedOptionIds: string[];
    /** 그 옵션 금액 합 */
    skippedOptionsAmount: number;
    refundAmount: number;
    now: Date;
  },
): Promise<void> {
  await tx
    .update(reservations)
    .set({
      skippedOptionIds: input.skippedOptionIds,
      skippedOptionsAmount: input.skippedOptionsAmount,
    })
    .where(eq(reservations.id, input.reservationId));
  if (input.refundAmount <= 0) return;
  await tx.insert(refunds).values({
    orderId: input.orderId,
    reservationId: input.reservationId,
    optionRequestId: input.requestId,
    reason: 'option_skipped',
    status: 'requested',
    band: null,
    penaltyRate: 0,
    refundAmount: input.refundAmount,
    penaltyAmount: 0,
    createdAt: input.now,
  });
}
