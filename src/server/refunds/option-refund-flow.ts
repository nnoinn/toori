// 하지 않은 옵션 돌려주기(S-111 ②, #659 고를 것 1 (가), 12/6 nnoinn)와 손님 신청으로 돌려주기(S-111 ③, #825)의 환불 진행. 서버에서만 부른다.
// 원장님 방문 처리(record-visit.ts)가 저장한 뒤 바로 runOptionSkippedRefund를, 원장님이 신청에 답한 뒤(option-refund-request.ts)
// runOptionRequestRefund를 부르고, 정리 작업(sweepStaleOptionRefunds)이 남은 것을 마무리한다.
// 포트원에 돌려줄 옵션 금액만 부분 취소하고(사유는 방문 처리 환불이 '하지 않은 옵션', 신청 환불은 신청마다 다른 사유,
// 지금 취소할 수 있는 금액 = 결제액 − 이미 돌려준 금액), 끝나면 기록을 끝내고 손님에게 알린다.
//
// 다른 환불과 다른 점: 고객 취소·무효는 포트원이 거절하면 진행 중 기록을 지우고 사람이 다시 누르게 한다. 옵션 환불은 방문 처리가 끝나서
// 다시 누를 사람이 없으므로 기록을 지우지 않고 정리 작업이 다시 요청한다. 앞선 요청이 이미 돌려줬으면 지금 취소할 수 있는 금액이 달라
// 포트원이 거절하고, 다시 요청하기 전에 취소 내역에서 이 사유의 환불을 먼저 찾으므로 두 번 돌려주지 않는다

import 'server-only';

import type { getDb } from '@/db';
import { notifyOptionSkippedRefund } from '@/server/notifications/alerts';
import { ORDER_SWEEP_BATCH, STALE_CANCEL_MINUTES } from '@/server/policy';

import {
  finishOptionRefund,
  type OptionRefundTarget,
  readOptionRefund,
  readOptionRequestRefund,
  readStaleOptionRefunds,
} from './option-refund-store';
import {
  lookUpRefundByReason,
  OPTION_SKIPPED_REFUND_REASON,
  optionRequestRefundReason,
  refundPayment,
  skipsPortOne,
} from './refund-payment';

type Db = ReturnType<typeof getDb>;

/** 포트원에 보내고 취소 내역에서 찾는 사유. 신청 환불은 신청마다 다르다 */
function portOneReason(target: OptionRefundTarget): string {
  return target.optionRequestId
    ? optionRequestRefundReason(target.optionRequestId)
    : OPTION_SKIPPED_REFUND_REASON;
}

/** finished: 돌려주고 기록을 끝냈다. already: 그 사이 다른 쪽이 끝냈다. pending: 결과를 기다리거나 다시 요청할 것(정리 작업이 끝낸다) */
export type OptionRefundOutcome =
  { state: 'finished'; refundAmount: number } | { state: 'already' } | { state: 'pending' };

/** 돌려준 환불을 기록하고 손님에게 알린다. 포트원이 금액을 알려주지 않으면 진행 중 기록의 금액으로 남긴다 */
async function finishAndNotify(
  db: Db,
  target: OptionRefundTarget,
  refund: { cancellationId: string | null; amount: number | null },
  now: Date,
): Promise<OptionRefundOutcome> {
  const refundAmount = refund.amount ?? target.refundAmount;
  const differs = refundAmount !== target.refundAmount;
  if (differs) {
    logOptionRefundError('돌려준 금액이 계산과 달라 운영자 확인이 필요해요:', target.reservationId);
  }
  const finished = await db.transaction((tx) =>
    finishOptionRefund(tx, {
      reservationId: target.reservationId,
      orderId: target.orderId,
      optionRequestId: target.optionRequestId,
      refundAmount,
      fullyRefunded: target.refundedAmount + refundAmount >= target.paidAmount,
      pgCancellationId: refund.cancellationId,
      reviewReason: differs
        ? `포트원 환불액 ${refundAmount}원이 계산한 ${target.refundAmount}원과 달라요`
        : null,
      now,
    }),
  );
  if (!finished) return { state: 'already' };
  notifyOptionSkippedRefund(db, target.reservationId, {
    refundAmount,
    optionNames: target.optionNames,
    optionRequestId: target.optionRequestId,
  });
  return { state: 'finished', refundAmount };
}

/** 포트원에 부분 취소를 요청하고 결과대로 끝낸다. 거절이면 앞선 요청이 돌려줬는지 취소 내역을 보고, 없으면 진행 중으로 둔다 */
async function requestRefund(
  db: Db,
  target: OptionRefundTarget,
  now: Date,
): Promise<OptionRefundOutcome> {
  const refund = await refundPayment({
    paymentId: target.paymentId,
    paidAmount: target.paidAmount,
    refundAmount: target.refundAmount,
    reason: portOneReason(target),
    cancellableAmount: target.paidAmount - target.refundedAmount,
  });
  if (refund.ok) return finishAndNotify(db, target, refund, now);
  // 결과를 기다리거나 모르면 진행 중으로 두고 정리 작업이 포트원에 물어 정한다
  if (refund.reason !== 'rejected') return { state: 'pending' };
  const found = await lookUpRefundByReason(target.paymentId, portOneReason(target));
  if (found.state === 'refunded') return finishAndNotify(db, target, found.refund, now);
  logOptionRefundError('포트원이 거절해서 정리 작업이 다시 요청해요:', target.reservationId);
  return { state: 'pending' };
}

/**
 * 방문 처리를 저장한 뒤 바로 부른다(원장님 서버 함수). 진행 중인 옵션 환불이 없으면(돌려줄 돈이 없었음) none.
 * 던지지 않는다: 방문 처리는 이미 저장됐고, 끝내지 못한 환불은 진행 중 기록이 남아 정리 작업이 마무리한다
 */
export async function runOptionSkippedRefund(
  db: Db,
  reservationId: string,
  now: Date,
): Promise<OptionRefundOutcome | { state: 'none' }> {
  try {
    const target = await readOptionRefund(db, reservationId);
    if (!target) return { state: 'none' };
    return await requestRefund(db, target, now);
  } catch (error) {
    logOptionRefundError('환불 진행 실패:', reservationId, error);
    return { state: 'pending' };
  }
}

/**
 * 원장님이 손님 신청에 답해 돌려주기로 한 옵션의 환불을 저장한 뒤 바로 부른다(S-111 ③). 진행 중 환불이 없으면(돌려줄 돈이 없었음) none.
 * 던지지 않는다: 답은 이미 저장됐고, 끝내지 못한 환불은 진행 중 기록이 남아 정리 작업이 마무리한다
 */
export async function runOptionRequestRefund(
  db: Db,
  requestId: string,
  now: Date,
): Promise<OptionRefundOutcome | { state: 'none' }> {
  try {
    const target = await readOptionRequestRefund(db, requestId);
    if (!target) return { state: 'none' };
    return await requestRefund(db, target, now);
  } catch (error) {
    logOptionRefundError('신청 환불 진행 실패:', requestId, error);
    return { state: 'pending' };
  }
}

/** 오래 진행 중으로 남은 옵션 환불 하나: 취소 내역에 있으면 끝내고, 처리 중이면 기다리고, 없으면 다시 요청한다 */
async function settleStale(
  db: Db,
  target: OptionRefundTarget,
  now: Date,
): Promise<OptionRefundOutcome> {
  // 시드·시나리오 주문은 포트원에 결제가 없어서 물을 수 없다. 포트원을 부르지 않는 환불이라 바로 끝낸다
  if (skipsPortOne(target.paymentId, target.refundAmount)) return requestRefund(db, target, now);
  const found = await lookUpRefundByReason(target.paymentId, portOneReason(target));
  if (found.state === 'refunded') return finishAndNotify(db, target, found.refund, now);
  if (found.state === 'pending') return { state: 'pending' };
  return requestRefund(db, target, now);
}

/**
 * 오래 진행 중으로 남은 옵션 환불 하나를 정리 작업과 같은 방법으로 처리한다(운영자 결제 문제 화면의 [다시 시도]).
 * 결과는 취소 환불 다시 시도와 같은 이름이다: finished(끝냄·다른 쪽이 끝냄), left(기다리거나 다시 요청할 것). 지우지 않아 cleared는 없다
 */
export async function settleStaleOptionRefund(
  db: Db,
  target: OptionRefundTarget,
  now: Date,
): Promise<'finished' | 'left'> {
  const outcome = await settleStale(db, target, now);
  return outcome.state === 'pending' ? 'left' : 'finished';
}

export type OptionRefundSweepSummary = { checked: number; finished: number; left: number };

/**
 * 진행 중으로 남은 옵션 환불을 정리한다(예약 작업 payments-sweep이 고객 취소 정리와 같이 부른다, sweep-cancels.ts).
 * 한 번에 ORDER_SWEEP_BATCH건까지, 한 건이 실패해도 나머지는 계속한다
 */
export async function sweepStaleOptionRefunds(
  db: Db,
  now: Date,
): Promise<OptionRefundSweepSummary> {
  const requestedBefore = new Date(now.getTime() - STALE_CANCEL_MINUTES * 60 * 1000);
  const stale = await readStaleOptionRefunds(db, { requestedBefore, limit: ORDER_SWEEP_BATCH });
  const summary: OptionRefundSweepSummary = { checked: stale.length, finished: 0, left: 0 };
  for (const target of stale) {
    try {
      const outcome = await settleStale(db, target, now);
      if (outcome.state === 'pending') summary.left += 1;
      else summary.finished += 1;
    } catch (error) {
      logOptionRefundError('옵션 환불 정리 실패:', target.reservationId, error);
      summary.left += 1;
    }
  }
  return summary;
}

/** 개인정보 없이 예약(또는 신청) id와 오류 이름만 남긴다 */
function logOptionRefundError(message: string, id: string, error?: unknown) {
  const detail = error === undefined ? '' : error instanceof Error ? error.name : 'unknown';
  console.error(`[option-refund] ${message}`, id, detail);
}
