// 예약 취소의 결제사 환불 (X-203, W14). 서버에서만 부른다.

import 'server-only';

import {
  cancelPortOnePayment,
  type FinishedCancellation,
  finishedCancellation,
  getPortOnePayment,
  type PortOneCancel,
} from '@/server/payments/portone';

/** 고객 취소 때 포트원에 보내는 사유. 웹훅이 포트원 취소 내역에서 이 사유를 보고 앱이 보낸 고객 취소인지 가른다(sync-cancel.ts) */
export const CUSTOMER_CANCEL_REASON = '고객 예약 취소';

/** 합의 후 취소(X-208) 때 포트원에 보내는 사유. 웹훅은 진행 중 기록이 있으면 정리 작업에 맡긴다(sync-cancel.ts) */
export const AGREED_CANCEL_REASON = '합의 후 취소';

/** 원장님 귀책 취소(X-207, #419) 때 포트원에 보내는 사유. 웹훅은 진행 중 기록이 있으면 정리 작업에 맡긴다(sync-cancel.ts) */
export const OWNER_FAULT_CANCEL_REASON = '원장님 사정 취소';

/** 취소 환불 이유마다 포트원에 보내는 사유 */
export const CANCEL_PG_REASONS = {
  customer_cancel: CUSTOMER_CANCEL_REASON,
  agreed_cancel: AGREED_CANCEL_REASON,
  owner_fault: OWNER_FAULT_CANCEL_REASON,
} as const;

/** 예약 무효(A-108, #423) 때 포트원에 보내는 사유. 무효 흐름이 포트원 취소 내역에서 이 사유로 무효 환불을 찾는다(void-flow.ts) */
export const VOID_REFUND_REASON = '예약 무효';

/**
 * 원장님이 방문 처리 때 뺀 옵션(S-111 ②, #659)을 돌려줄 때 포트원에 보내는 사유. 옵션 환불 흐름이 포트원 취소 내역에서 이 사유로 찾고
 * (option-refund-flow.ts), 웹훅은 이용 완료한 예약에 이 사유의 취소가 있어도 이상으로 보지 않는다(sync-cancel.ts)
 */
export const OPTION_SKIPPED_REFUND_REASON = '하지 않은 옵션';

const OPTION_REQUEST_REFUND_REASON_PREFIX = '받지 않은 옵션 환불 신청 ';

/**
 * 손님 옵션 환불 신청(S-111 ③, #825)으로 돌려줄 때 포트원에 보내는 사유. 신청마다 달라서, 같은 결제에서 방문 처리 때 뺀 옵션 환불이나
 * 다른 신청의 환불과 취소 내역에서 섞이지 않는다
 */
export function optionRequestRefundReason(requestId: string): string {
  return `${OPTION_REQUEST_REFUND_REASON_PREFIX}${requestId}`;
}

/** 옵션 환불(방문 처리 때 뺀 옵션, 신청으로 돌려준 옵션)의 포트원 사유인지. 이용 완료한 예약에 생겨도 되는 취소다 */
export function isOptionRefundReason(reason: string | null): boolean {
  if (reason === null) return false;
  return (
    reason === OPTION_SKIPPED_REFUND_REASON ||
    reason.startsWith(OPTION_REQUEST_REFUND_REASON_PREFIX)
  );
}

/** 포트원 취소 내역에서 사유로 찾은 환불. refunded: 끝난 환불이 있다. pending: 결제사가 처리 중이거나 포트원에 묻지 못했다. none: 없다 */
export type RefundLookupByReason =
  { state: 'refunded'; refund: FinishedCancellation } | { state: 'pending' } | { state: 'none' };

/** 포트원 취소 내역에서 그 사유의 끝난 환불을 찾는다. 같은 결제의 다른 환불(앞선 고객 취소 등)과 섞이지 않게 사유로 가른다 */
export async function lookUpRefundByReason(
  paymentId: string,
  reason: string,
): Promise<RefundLookupByReason> {
  const lookup = await getPortOnePayment(paymentId);
  if (!lookup.ok) return lookup.reason === 'unavailable' ? { state: 'pending' } : { state: 'none' };
  const refund = finishedCancellation({
    ...lookup.payment,
    cancellations: lookup.payment.cancellations.filter(
      (cancellation) => cancellation.reason === reason,
    ),
  });
  if (refund) return { state: 'refunded', refund };
  return lookup.payment.cancelInProgress ? { state: 'pending' } : { state: 'none' };
}

/**
 * 시드·시나리오가 만든 주문의 결제 번호 앞부분(scripts/dev-db.mjs). 포트원에 결제가 없어서 부를 수 없다.
 * 진짜 주문은 toori-로 시작해서(newPaymentId) 여기에 걸리지 않고, 모르는 번호는 포트원에 물어 실패하게 둔다
 */
const NO_PG_PAYMENT_PREFIXES = ['seed_', 'scenario_'];

/** 포트원을 부르지 않아도 되는 환불인지. 돌려줄 돈이 없거나(쿠폰 전액 결제) 시드·시나리오 주문이다 */
export function skipsPortOne(paymentId: string, refundAmount: number): boolean {
  return (
    refundAmount === 0 || NO_PG_PAYMENT_PREFIXES.some((prefix) => paymentId.startsWith(prefix))
  );
}

/** 결제액 중 환불액만 돌려준다. 사유는 고객 취소가 기본이고, 합의 후 취소는 AGREED_CANCEL_REASON을 넘긴다 */
export async function refundPayment(input: {
  paymentId: string;
  paidAmount: number;
  refundAmount: number;
  reason?: string;
  /** 지금 취소할 수 있는 금액. 이미 일부 돌려준 결제(무효의 남은 금액)면 결제액 − 돌려준 금액, 기본은 결제액 */
  cancellableAmount?: number;
}): Promise<PortOneCancel> {
  const { paymentId, paidAmount, refundAmount, reason = CUSTOMER_CANCEL_REASON } = input;
  if (skipsPortOne(paymentId, refundAmount)) {
    return { ok: true, cancellationId: null, amount: refundAmount };
  }
  return cancelPortOnePayment(paymentId, reason, {
    amount: refundAmount,
    currentCancellableAmount: input.cancellableAmount ?? paidAmount,
  });
}
