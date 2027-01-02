// 정산 규칙(settle-rules.ts)에 넘길 예약 값을 읽는 SQL 조각 (X-206, #394 리뷰 1·2번). 서버에서만 부른다.
// 원장님 정산 내역(settlement-store.ts)과 목요일 묶기(batch-store.ts)가 같은 조각을 써서,
// 한쪽만 바뀌어 원장님이 보는 금액과 실제로 묶이는 금액이 달라지는 일이 없게 한다.

import 'server-only';

import { and, eq, inArray, isNotNull, isNull, not, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

import { disputes, orders, refunds, reservations, slots } from '@/db/schema';
import type { CancelActor, ReservationStatus, VisitResult } from '@/db/schema/payments';
import { hasOpenDispute, openDisputeReceivedAt } from '@/server/disputes/conditions';
import {
  hasOpenOptionRefund,
  openOptionRefundRequestedAt,
  optionRejectedAt,
} from '@/server/refunds/option-refund-conditions';

/** 고객 취소·합의 후 취소의 끝난 환불 기록(한 예약에 하나, refunds_cancel_unique는 원장님 귀책 취소까지 묶는다). leftJoin(cancelRefund, cancelRefundJoin) */
export const cancelRefund = alias(refunds, 'cancel_refund');

export const cancelRefundJoin = and(
  eq(cancelRefund.reservationId, reservations.id),
  inArray(cancelRefund.reason, ['customer_cancel', 'agreed_cancel']),
  eq(cancelRefund.status, 'done'),
);

/** 운영자 취소 환불(admin_exception)이 있는 예약. 원장님 기준 금액이 0이다(기술 가이드 7장 "앱을 거치지 않은 취소") */
export const hasAdminRefund = sql<boolean>`exists (select 1 from ${refunds} where ${refunds.reservationId} = ${reservations.id} and ${refunds.reason} = 'admin_exception')`;

/** 예약 무효(A-108, #423)가 진행 중인 예약. 무효가 끝나면 정산 줄이 없으므로 끝날 때까지 묶지 않는다 */
export const voidInProgress = sql<boolean>`exists (select 1 from ${refunds} where ${refunds.reservationId} = ${reservations.id} and ${refunds.reason} = 'void' and ${refunds.status} = 'requested')`;

/**
 * 시작한 뒤에 확인된 원장님 사정 취소(A-104)가 진행 중인 예약. 끝나면 정산 줄이 없으므로 끝날 때까지 묶지 않는다. 확인 중인 이의제기가
 * 있어서 이미 보류지만, 무효와 같이 한 번 더 막는다
 */
export const ownerFaultInProgress = sql<boolean>`exists (select 1 from ${refunds} where ${refunds.reservationId} = ${reservations.id} and ${refunds.reason} = 'owner_fault' and ${refunds.status} = 'requested')`;

/**
 * 정산 금액에 쓰는 칸: 예약 금액(판매가 + 고른 옵션 − 뺀 옵션, S-111)과 확정 때 예약에 남긴 플랫폼 수수료율(X-210).
 * 비율이 비어 있으면 이 칸 전에 확정된 예약이라 0%다. 샵의 지금 등급은 보지 않는다(등급이 바뀌어도 확정된 예약의 정산은 그대로).
 * reservations·slots·orders를 조인한 쿼리에서 쓴다. 예약 금액은 bookingAmountOf로 만든다
 */
export const settleAmountColumns = {
  salePrice: slots.salePrice,
  optionsAmount: orders.optionsAmount,
  skippedOptionsAmount: reservations.skippedOptionsAmount,
  platformFeeRate: sql<number>`coalesce(${reservations.platformFeeRate}, 0)`,
};

/** 정산 규칙(SettleTarget)에 필요한 칸. reservations·slots를 조인하고 cancelRefund를 leftJoin한 쿼리에서 쓴다 */
export const settleTargetColumns = {
  status: reservations.status,
  visitResult: reservations.visitResult,
  visitRecordedAt: reservations.visitRecordedAt,
  cancelledAt: reservations.cancelledAt,
  // 거절된 옵션 환불 신청이 있으면 이의제기 접수 기한이 늦어진다(S-111 ③)
  optionRejectedAt: optionRejectedAt(reservations.id),
  cancelActor: reservations.cancelActor,
  startAt: slots.startAt,
  voidedAt: reservations.voidedAt,
  cancelPenaltyRate: cancelRefund.penaltyRate,
  hasAdminRefund,
};

/**
 * 이의제기로 보류하는 조건과 보류를 시작한 시각: 확인 중 이의제기가 있거나, 답을 기다리는 옵션 환불 신청(S-111 ③)이 있다.
 * 신청의 보류 이유는 따로 두지 않고 '이의제기 중'과 같게 보인다(12/13 nnoinn, #825). 둘 다면 먼저 받은 시각이다.
 * reservations를 조인한 쿼리에서 쓴다
 */
export const disputeHoldColumns = {
  hasOpenDispute: sql<boolean>`(${hasOpenDispute(reservations.id)} or ${hasOpenOptionRefund(reservations.id)})`,
  openDisputeReceivedAt:
    sql<Date | null>`least(${openDisputeReceivedAt(reservations.id)}, ${openOptionRefundRequestedAt(reservations.id)})`.mapWith(
      disputes.receivedAt,
    ),
};

/** DB의 check 제약이 정해 둔 값만 허용하는 칸을 좁힌다 */
export function narrowSettleTarget<
  T extends { status: string; visitResult: string | null; cancelActor: string | null },
>(
  row: T,
): Omit<T, 'status' | 'visitResult' | 'cancelActor'> & {
  status: ReservationStatus;
  visitResult: VisitResult | null;
  cancelActor: CancelActor | null;
} {
  return {
    ...row,
    status: row.status as ReservationStatus,
    visitResult: row.visitResult as VisitResult | null,
    cancelActor: row.cancelActor as CancelActor | null,
  };
}

/**
 * 정산 줄을 만들 수 있는 예약(정산 규칙 settlementKindOf와 같은 조건을 SQL로):
 * 방문·노쇼 처리된 이용 완료이거나, 끝난 고객 취소·합의 후 취소 환불이 있는 취소. 운영자 취소 환불이 있으면 뺀다.
 * 원장님 사정 취소·자동 취소·운영자 취소는 정산 줄이 없어서 묶기 후보에서 뺀다(#394 리뷰 2번, 읽는 줄이 계속 늘지 않게).
 * 무효로 처리했거나 무효가 진행 중인 예약도 뺀다(A-108, #423). 원장님 사정 취소로 바꾸는 중인 예약도 같다(A-104)
 */
export const settleableReservation = and(
  or(
    and(
      eq(reservations.status, 'completed'),
      inArray(reservations.visitResult, ['visited', 'no_show']),
    ),
    and(
      eq(reservations.status, 'cancelled'),
      inArray(reservations.cancelActor, ['customer', 'agreed']),
      isNotNull(cancelRefund.penaltyRate),
    ),
  ),
  not(hasAdminRefund),
  isNull(reservations.voidedAt),
  not(voidInProgress),
  not(ownerFaultInProgress),
);
