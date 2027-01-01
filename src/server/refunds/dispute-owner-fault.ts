'use server';

// 시작한 뒤에 확인된 원장님 사정 취소 (A-104 결론 [원장님 사정 취소로 바꿈], X-207, 12/29 nnoinn). 운영자 이의제기 화면(강규민)에서 부른다.
// 모두 운영자만(requireAdmin). 손님이 예약 시각에 갔는데 샵이 닫혀 있던 것처럼, 서비스가 시작된 뒤에 원장님 사정이 확인됐을 때 쓴다.
//
// - 결과는 시작 전 원장님 사정 취소(S-409)와 같다: 결제액 전부(이미 돌려준 옵션 금액은 빼고)와 쓴 쿠폰을 돌려주고, 보상 쿠폰을 주고,
//   원장님은 정산 0원에 패널티를 낸다. 예약은 '취소'(원장님 사정)가 되고 방문·노쇼 기록은 남는다
// - 확인 중인 이의제기에서만 하고 결론 메모가 필수다. 카카오톡으로 받은 것은 먼저 이의제기로 등록한다
// - 처리 순서: 진행 중 기록(운영자 처리 기록과 같이) → 포트원 환불 → 한 트랜잭션에서 예약·쿠폰·패널티·이의제기 결론 → 손님·원장님 알림.
//   환불부터는 원장님 사정 취소와 같은 함수(cancel-flow.ts)다. 중간에 멈추면 정리 작업(payments-sweep)과 운영자 [다시 시도]가 끝내고,
//   다시 눌러도 처음 저장한 금액으로 이어서 한다
// - 서비스 점검(A-117): '결제만 멈춤'이면 돌려줄 돈이 있는 것만, '전체 점검'이면 모두 막는다(MAINTENANCE, 무효와 같다)

import { z } from 'zod';

import { getDb } from '@/db';
import { getRequestNow } from '@/lib/request-time';
import { ok } from '@/lib/result';
import { requireAdmin } from '@/server/auth';
import { disputeContentProblem } from '@/server/disputes/rules';
import { getPaymentPause, maintenanceFail } from '@/server/maintenance';
import { OWNER_FAULT_COUPON_AMOUNT, OWNER_FAULT_PENALTY_AMOUNT } from '@/server/policy/owner-fault';

import { runCancelRefund } from './cancel-flow';
import { ownerFaultChangeFail, type OwnerFaultChangeResult } from './dispute-owner-fault-errors';
import { readOwnerFaultChange, startOwnerFaultChange } from './dispute-owner-fault-store';
import { ownerFaultChangeBlock, ownerFaultChangeRequest } from './owner-fault-rules';
import { OWNER_FAULT_CANCEL_REASON } from './refund-payment';
import type { ChangedToOwnerFault, OwnerFaultChangePreview } from './types';

const idSchema = z.uuid();

/** 확인 창의 값(금액과 막힌 이유). 화면은 금액을 계산하지 않고 이 값을 보여준다 */
export async function previewOwnerFaultChange(
  disputeId: string,
): Promise<OwnerFaultChangeResult<OwnerFaultChangePreview>> {
  const auth = await requireAdmin();
  if (!auth.ok) return auth;
  if (!idSchema.safeParse(disputeId).success) return ownerFaultChangeFail('DISPUTE_NOT_FOUND');
  const change = await readOwnerFaultChange(getDb(), disputeId);
  if (!change) return ownerFaultChangeFail('DISPUTE_NOT_FOUND');
  const { target, state } = change;
  const inProgress = target.requested !== null;
  const blockReason = inProgress ? null : ownerFaultChangeBlock(state);
  return ok({
    disputeId,
    reservationId: target.reservationId,
    changeable: blockReason === null,
    blockReason,
    inProgress,
    paidAmount: target.paidAmount,
    refundedAmount: target.refundedAmount,
    refundAmount: ownerFaultChangeRequest(target, await getRequestNow()).refundAmount,
    usedCouponAmount: target.couponAmount,
    compensationCouponAmount: OWNER_FAULT_COUPON_AMOUNT,
    penaltyAmount: OWNER_FAULT_PENALTY_AMOUNT,
  });
}

/** 원장님 사정 취소로 바꾸고 이의제기 결론을 기록한다 */
export async function changeToOwnerFault(input: {
  disputeId: string;
  /** 결론 메모(필수). 예: "11/14 샵이 닫혀 있었던 것을 원장님이 확인". 이미 시작한 것을 이어서 하면 처음 메모를 쓰고 이 값은 보지 않는다 */
  memo: string;
}): Promise<OwnerFaultChangeResult<ChangedToOwnerFault>> {
  const auth = await requireAdmin();
  if (!auth.ok) return auth;
  if (!idSchema.safeParse(input?.disputeId).success) {
    return ownerFaultChangeFail('DISPUTE_NOT_FOUND');
  }
  const now = await getRequestNow();
  const db = getDb();
  const { disputeId } = input;

  const change = await readOwnerFaultChange(db, disputeId);
  if (!change) return ownerFaultChangeFail('DISPUTE_NOT_FOUND');
  const { target, state } = change;
  const { reservationId } = target;
  let { requested } = target;
  const rawMemo = typeof input.memo === 'string' ? input.memo : '';
  if (!requested) {
    const memoProblem = disputeContentProblem(rawMemo);
    if (memoProblem) {
      return ownerFaultChangeFail(
        memoProblem === 'DISPUTE_CONTENT_REQUIRED' ? 'MEMO_REQUIRED' : memoProblem,
      );
    }
    const blocked = ownerFaultChangeBlock(state);
    if (blocked) return ownerFaultChangeFail(blocked);
  }
  const { refundAmount } = ownerFaultChangeRequest(target, now);
  const pause = await getPaymentPause(now);
  if (pause && (refundAmount > 0 || pause.mode === 'full')) return maintenanceFail(pause, now);

  if (!requested) {
    try {
      const started = await startOwnerFaultChange(db, {
        disputeId,
        reservationId,
        memo: rawMemo.trim(),
        adminId: auth.data.userId,
        now,
      });
      if (typeof started === 'string') return ownerFaultChangeFail(started);
      requested = started;
    } catch (error) {
      logChangeError('시작 저장 실패:', reservationId, error);
      return ownerFaultChangeFail('REFUND_FAILED');
    }
  }

  try {
    const result = await runCancelRefund(db, {
      target: { ...target, requested },
      requested,
      now,
      pgReason: OWNER_FAULT_CANCEL_REASON,
    });
    if (result.ok) return ok({ disputeId, reservationId, refundAmount: result.data.refundAmount });
    switch (result.error.code) {
      case 'REFUND_FAILED':
        return ownerFaultChangeFail('REFUND_FAILED');
      // 그 사이 정리 작업이나 [다시 시도]가 끝냈다. 이의제기 결론도 기록돼 있다
      case 'ALREADY_CANCELLED':
        return ownerFaultChangeFail('ALREADY_RESOLVED');
      default:
        return ownerFaultChangeFail('CHANGE_FINISHING');
    }
  } catch (error) {
    // 진행 중 기록이 남아 있어서 정리 작업이 마무리한다. 다시 누르면 저장해 둔 값으로 이어서 한다
    logChangeError('환불 진행 실패:', reservationId, error);
    return ownerFaultChangeFail('CHANGE_FINISHING');
  }
}

function logChangeError(message: string, reservationId: string, error: unknown) {
  console.error(
    `[owner-fault-change] ${message}`,
    reservationId,
    error instanceof Error ? error.name : 'unknown',
  );
}
