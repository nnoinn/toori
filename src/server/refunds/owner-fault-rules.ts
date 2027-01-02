// 원장님 귀책 취소(S-409, X-207, #419)의 판단. 서버에서만 부른다.
// 원장님이 직접 하는 취소(owner-fault-cancel.ts)와 운영자가 대신 하는 취소(admin-owner-fault-cancel.ts, #373 ③-2)가 같이 써서
// 막는 조건·금액·이어서 하기가 늘 같다(결과와 금액은 원장님이 직접 한 것과 같다, #373 ③)

import 'server-only';

import type { DisputeStatus } from '@/db/schema/admin';
import type { CancelActor, ReservationStatus } from '@/db/schema/payments';
import { OWNER_FAULT_COUPON_AMOUNT, OWNER_FAULT_PENALTY_AMOUNT } from '@/server/policy/owner-fault';

import { calcRefund } from './calc-refund';
import type { RefundErrorCode } from './errors';
import type { RefundTarget, RequestedCancel } from './refund-store';
import type { OwnerFaultCancelPreview, OwnerFaultChangePreview } from './types';

/** 지금 원장님 귀책 취소를 막는 이유. 취소할 수 있으면 null */
export function ownerFaultBlock(
  target: RefundTarget,
  now: Date,
): Extract<RefundErrorCode, 'ALREADY_CANCELLED' | 'ALREADY_STARTED'> | null {
  if (target.status === 'cancelled') return 'ALREADY_CANCELLED';
  // 방문·노쇼 처리됐거나 서비스가 시작됐다
  if (target.status === 'completed' || now.getTime() >= target.startAt.getTime()) {
    return 'ALREADY_STARTED';
  }
  return null;
}

function calcOwnerFault(target: RefundTarget, now: Date) {
  return calcRefund({
    paidAmount: target.paidAmount,
    bookingAmount: target.bookingAmount,
    startAt: target.startAt,
    now,
    reason: 'owner_fault',
  });
}

/** 확인 창에 보여 줄 금액. 취소된 예약은 부른 쪽이 먼저 ALREADY_CANCELLED로 막는다 */
export function ownerFaultPreview(target: RefundTarget, now: Date): OwnerFaultCancelPreview {
  return {
    reservationId: target.reservationId,
    cancellable: ownerFaultBlock(target, now) === null,
    paidAmount: target.paidAmount,
    refundAmount: calcOwnerFault(target, now).refundAmount,
    usedCouponAmount: target.couponAmount,
    compensationCouponAmount: OWNER_FAULT_COUPON_AMOUNT,
    penaltyAmount: OWNER_FAULT_PENALTY_AMOUNT,
    startAt: target.startAt.toISOString(),
    serverNow: now.toISOString(),
  };
}

/**
 * 환불 진행(cancel-flow.ts)에 넘길 원장님 귀책 취소 요청. 막히면 그 코드.
 * - 진행 중인 원장님 귀책 취소를 다시 누른 것이면 저장해 둔 값으로 이어서 한다(그 사이 시작 시각이 지나도 돈은 이미 돌아가는 중이다)
 * - 다른 취소(고객 취소·합의 후 취소)나 예약 무효(A-108)가 진행 중이면 CANCEL_FINISHING(그쪽이 끝낸다. 진행 중 환불은 예약당 하나, VOID-05)
 */
export function ownerFaultRequest(
  target: RefundTarget,
  now: Date,
):
  | { ok: true; requested: RequestedCancel }
  | {
      ok: false;
      code: Extract<RefundErrorCode, 'ALREADY_CANCELLED' | 'ALREADY_STARTED' | 'CANCEL_FINISHING'>;
    } {
  const resuming = target.requested?.reason === 'owner_fault' && target.status === 'confirmed';
  if (!resuming) {
    const blocked = ownerFaultBlock(target, now);
    if (blocked) return { ok: false, code: blocked };
  }
  if ((target.requested && target.requested.reason !== 'owner_fault') || target.voidInProgress) {
    return { ok: false, code: 'CANCEL_FINISHING' };
  }
  const calc = calcOwnerFault(target, now);
  return {
    ok: true,
    requested: target.requested ?? {
      reason: 'owner_fault',
      band: null,
      penaltyRate: calc.penaltyRate,
      refundAmount: calc.refundAmount,
      penaltyAmount: calc.penaltyAmount,
      requestedAt: now,
    },
  };
}

/** 이의제기 결론을 [원장님 사정 취소로 바꿈]으로 할 수 없는 이유 */
export type OwnerFaultChangeBlock = NonNullable<OwnerFaultChangePreview['blockReason']>;

/** 판단에 필요한 이의제기와 예약의 값(dispute-owner-fault-store.ts) */
export type OwnerFaultChangeState = {
  disputeStatus: DisputeStatus;
  status: ReservationStatus;
  cancelActor: CancelActor | null;
  voidedAt: Date | null;
  /** 정산에 묶인 줄이 있다 */
  settlementBundled: boolean;
  /** 원장님 사정 취소가 아닌 환불(무효, 옵션 환불, 다른 취소)이 진행 중이다 */
  otherRefundInProgress: boolean;
};

/**
 * 시작한 뒤에 확인된 원장님 사정 취소(A-104, 12/29 nnoinn)를 새로 시작할 수 없는 이유. 없으면 null.
 * - 확인 중인 이의제기에서만 한다. 이의제기는 서비스가 시작된 뒤에 받으므로 시작 시각은 따로 보지 않는다
 * - 방문·노쇼로 처리된 예약도 된다(시작 24시간 뒤에는 저절로 방문 처리돼서, 막으면 대부분 쓸 수 없다)
 * - 이미 취소된 예약은 안 된다. 손님이 먼저 취소한 예약은 원장님이 전액 환불에 동의하면 무효(A-108)로 처리한다
 * - 정산에 묶인 예약은 무효처럼 막는다. 확인 중인 이의제기가 있으면 묶이지 않아서 만약을 위한 확인이다
 */
export function ownerFaultChangeBlock(state: OwnerFaultChangeState): OwnerFaultChangeBlock | null {
  if (state.disputeStatus !== 'open') return 'ALREADY_RESOLVED';
  if (state.voidedAt) return 'ALREADY_VOIDED';
  if (state.status === 'cancelled') {
    return state.cancelActor === 'customer' ? 'CUSTOMER_CANCELLED' : 'ALREADY_CANCELLED';
  }
  if (state.settlementBundled) return 'SETTLEMENT_BUNDLED';
  if (state.otherRefundInProgress) return 'REFUND_IN_PROGRESS';
  return null;
}

/**
 * 시작한 뒤에 바꾸는 원장님 사정 취소의 환불. 결제액에서 이미 돌려준 금액(뺀 옵션, S-111)을 뺀 나머지 전부이고 위약금은 없다.
 * 진행 중인 취소가 있으면 처음 저장한 값으로 이어서 한다
 */
export function ownerFaultChangeRequest(
  target: Pick<RefundTarget, 'paidAmount' | 'refundedAmount' | 'requested'>,
  now: Date,
): RequestedCancel {
  return (
    target.requested ?? {
      reason: 'owner_fault',
      band: null,
      penaltyRate: 0,
      refundAmount: Math.max(0, target.paidAmount - target.refundedAmount),
      penaltyAmount: 0,
      requestedAt: now,
    }
  );
}
