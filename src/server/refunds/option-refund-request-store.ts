// 받지 않은 옵션 환불 신청(S-111 ③, #825)의 DB 읽기·저장. 서버에서만 부른다.
// 내 예약·내 샵 예약인지와 신청할 수 있는지는 option-refund-request.ts와 rules가 본다.
// 신청은 예약 줄을 잠근 트랜잭션에서 넣어서, 같은 예약에 두 신청이 동시에 들어와도 하나만 들어간다(답을 기다리는 신청은 하나, open_unique).

import 'server-only';

import { desc, eq, inArray, isNotNull } from 'drizzle-orm';

import type { getDb } from '@/db';
import {
  adminProfiles,
  optionRefundRequestItems,
  optionRefundRequests,
  orders,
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
};

/** 저장된 신청 한 건과 옵션마다의 결과 */
export type OptionRefundRequestRow = {
  id: string;
  status: OptionRefundRequestStatus;
  requestedAt: Date;
  answerDueAt: Date;
  answeredAt: Date | null;
  /** 답한 계정이 운영자인지(운영자 확인으로 넘어와 대신 답함) */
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
      status: reservations.status,
      visitResult: reservations.visitResult,
      startAt: slots.startAt,
      visitRecordedAt: reservations.cancelledAt,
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
      answeredAt: optionRefundRequests.answeredAt,
      answeredByAdmin: isNotNull(adminProfiles.userId).mapWith(Boolean),
      rejectReason: optionRefundRequests.rejectReason,
    })
    .from(optionRefundRequests)
    .leftJoin(adminProfiles, eq(adminProfiles.userId, optionRefundRequests.answeredBy))
    .where(eq(optionRefundRequests.reservationId, optionRefundRequests.reservationId))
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
export const OPTION_REFUND_OPEN_UNIQUE = 'option_refund_requests_open_unique_x';
