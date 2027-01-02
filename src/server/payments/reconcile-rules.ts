// 포트원 결제와 우리 기록을 견주는 규칙 (#1088 12/25 nnoinn). 계산만 한다. 포트원을 부르고 저장하는 것은 reconcile.ts가 한다.

import type { OrderStatus, RefundStatus, ReservationStatus } from '@/db/schema';
import { addHours, startOfKstDay } from '@/lib/time';
import {
  PAYMENT_RECONCILE_DAYS,
  PAYMENT_RECONCILE_HOUR,
  STALE_ORDER_MINUTES,
} from '@/server/policy';

import type { PortOnePayment } from './portone';

/** 결제 번호 하나에 대한 우리 기록 */
export type PaymentRecord = {
  orderStatus: OrderStatus;
  /** 예약이 없으면 null */
  reservationStatus: ReservationStatus | null;
  refunds: {
    refundId: string;
    status: RefundStatus;
    amount: number;
    processedAt: Date | null;
    reviewReason: string | null;
  }[];
};

export type Verdict =
  /** 맞거나, 다른 작업이 아직 처리하는 중이다 */
  | { kind: 'ok' }
  /** 포트원 결과가 우리 주문·예약에 반영되지 않았다. 웹훅과 같은 처리로 맞춘다 */
  | { kind: 'missed' }
  /**
   * 돌려준 돈이 기록한 환불과 다르다. 저절로 고칠 수 없어서 사람이 본다.
   * refundId: 이유(reason)를 적을 환불 기록. 적을 곳이 없으면 null
   */
  | { kind: 'refundDiffers'; refundId: string | null; reason: string };

const OK: Verdict = { kind: 'ok' };

/** 맞춰 볼 기간. 끝은 지금보다 앞이라, 막 바뀐 결제는 웹훅과 정리 작업에 먼저 맡기고 다음 날 본다 */
export function reconcileRange(now: Date): { from: Date; until: Date } {
  return {
    from: addHours(now, -24 * PAYMENT_RECONCILE_DAYS),
    until: new Date(now.getTime() - STALE_ORDER_MINUTES * 60 * 1000),
  };
}

/** 오늘 맞춰 볼 시각이 지났으면 그 시각, 아직이면 null. 이 시각 뒤에 끝낸 기록이 없으면 지금 한다 */
export function reconcileDueSince(now: Date): Date | null {
  const dueAt = addHours(startOfKstDay(now), PAYMENT_RECONCILE_HOUR);
  return now < dueAt ? null : dueAt;
}

/** 포트원이 돌려준 금액의 합. 금액을 모르는 취소가 있으면 null */
function returnedAmount(payment: Pick<PortOnePayment, 'cancellations'>): number | null {
  let sum = 0;
  for (const { amount } of payment.cancellations) {
    if (amount === null) return null;
    sum += amount;
  }
  return sum;
}

export function judgePayment(
  payment: Pick<PortOnePayment, 'status' | 'cancellations' | 'cancelInProgress'>,
  record: PaymentRecord,
  now: Date,
): Verdict {
  // 결제 대기·결제 확인 주문과 진행 중인 환불은 10분마다 도는 정리가 끝낸다
  if (record.orderStatus === 'pending' || record.orderStatus === 'paid') return OK;
  if (payment.cancelInProgress) return OK;
  if (record.refunds.some((refund) => refund.status === 'requested')) return OK;

  if (record.orderStatus === 'failed' && payment.status === 'PAID') return { kind: 'missed' };
  // 실패한 주문의 돈이 모두 돌아갔으면 남은 것이 없다
  if (record.orderStatus === 'failed' && payment.status !== 'PARTIAL_CANCELLED') return OK;

  const returned = returnedAmount(payment);
  const recorded = record.refunds.reduce((sum, refund) => sum + refund.amount, 0);
  if (returned === recorded) return OK;
  // 앱을 거치지 않은 취소가 예정 예약에 반영되지 않았다
  if (record.reservationStatus === 'confirmed' && payment.cancellations.length > 0)
    return { kind: 'missed' };

  // 목록을 읽은 뒤에 끝난 환불일 수 있다. 다음 날 다시 본다
  const settledBefore = reconcileRange(now).until;
  if (record.refunds.some(({ processedAt }) => processedAt !== null && processedAt > settledBefore))
    return OK;
  // 어제 올린 것을 다시 올리지 않는다. 금액이 그 뒤에 또 바뀌었으면 이유가 달라서 새로 올린다
  const reason = refundDiffersReason(returned, recorded);
  if (record.refunds.some((refund) => refund.reviewReason === reason)) return OK;
  return { kind: 'refundDiffers', refundId: latestUnmarkedRefund(record.refunds), reason };
}

/** 확인할 이유가 아직 없는 환불 기록 중 가장 나중에 끝난 것 */
function latestUnmarkedRefund(refunds: PaymentRecord['refunds']): string | null {
  const [latest] = refunds
    .filter((refund) => refund.reviewReason === null)
    .toSorted((a, b) => (b.processedAt?.getTime() ?? 0) - (a.processedAt?.getTime() ?? 0));
  return latest?.refundId ?? null;
}

/** 운영자 결제·환불 확인 화면의 '금액 확인이 필요한 환불'에 보일 이유. returned는 포트원이 돌려준 금액(모르면 null) */
export function refundDiffersReason(returned: number | null, recorded: number): string {
  const ours = `기록한 환불은 ${recorded}원이에요`;
  return returned === null
    ? `포트원이 돌려준 금액을 알 수 없고, ${ours}`
    : `포트원이 돌려준 돈은 ${returned}원인데, ${ours}`;
}
