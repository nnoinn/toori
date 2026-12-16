// 옵션 환불 신청(S-111 ③, #825)에 답하는 저장과 그 뒤 일. 원장님 답(option-refund-request.ts)과 운영자가 대신 하는 답
// (admin-option-refund.ts)이 같이 써서 결과와 금액이 같다(12/13 nnoinn). 누가 답할 수 있는지는 부르는 쪽이 먼저 본다. 서버에서만 부른다.
//
// 이미 돌려준 옵션(신청 뒤 방문 처리 때 뺀 것)은 돌려줌으로만 남기고 돌려줄 금액에 넣지 않는다. 그래야 같은 옵션을 두 번 돌려주지 않는다

import 'server-only';

import type { getDb } from '@/db';
import { disputeDeadline } from '@/server/disputes/rules';
import { notifyOptionRefundRejected } from '@/server/notifications/alerts';

import { runOptionRequestRefund } from './option-refund-flow';
import { optionRefundAmount, splitOptionRefundAnswer } from './option-refund-request-rules';
import {
  addOptionRequestRefund,
  answerOptionRefundRequest,
  type OptionRefundRequestRow,
  type OptionRefundRequestTargetRow,
  readOptionRefundPayment,
} from './option-refund-request-store';
import type { AnsweredOptionRefund } from './option-refund-request-types';

type Db = ReturnType<typeof getDb>;
type DbTx = Pick<Db, 'select' | 'update' | 'insert'>;

/** 저장한 답. 거절한 옵션이 있으면 손님에게 알릴 이의제기 기한, 없으면 null */
export type SavedOptionRefundAnswer = AnsweredOptionRefund & { disputeDeadlineAt: Date | null };

export type OptionRefundAnswerProblem =
  | 'INVALID_INPUT'
  /** 거절한 옵션이 있는데 손님에게 보일 사유가 없다 */
  | 'REJECT_REASON_REQUIRED'
  | 'RESERVATION_NOT_FOUND'
  | 'REFUND_IN_PROGRESS'
  /** 그 사이 다른 쪽이 답했거나 닫혔다 */
  | 'NOT_PENDING';

/**
 * 신청한 옵션마다 답을 남기고, 돌려주는 옵션은 예약의 돌려준 옵션에 더하고 진행 중 환불을 넣는다. 예약 줄을 잠근 트랜잭션에서 부른다.
 * 신청한 옵션 중 refundOptionIds에 없는 것은 거절이다(이미 돌려준 옵션은 넣지 않아도 돌려줌이다)
 */
export async function answerOptionRefundInTx(
  tx: DbTx,
  input: {
    target: OptionRefundRequestTargetRow;
    request: OptionRefundRequestRow;
    refundOptionIds: readonly string[];
    /** 거절 사유(앞뒤 공백을 뺀 값). 손님에게 보인다 */
    rejectReason: string | null;
    /** 답한 계정(profiles.id) */
    answeredBy: string;
    /** 운영자가 대신 답한다 */
    byAdmin: boolean;
    now: Date;
  },
): Promise<
  { ok: true; data: SavedOptionRefundAnswer } | { ok: false; problem: OptionRefundAnswerProblem }
> {
  const { target, request, refundOptionIds, rejectReason, now } = input;
  const requestedIds = request.items.map((item) => item.optionId);
  const alreadyRefunded = new Set(target.refundedOptionIds);
  const answer = splitOptionRefundAnswer(target.orderOptions, requestedIds, [
    ...refundOptionIds,
    ...requestedIds.filter((id) => alreadyRefunded.has(id) && !refundOptionIds.includes(id)),
  ]);
  if (!answer) return { ok: false, problem: 'INVALID_INPUT' };
  if (answer.rejected.length > 0 && !rejectReason) {
    return { ok: false, problem: 'REJECT_REASON_REQUIRED' };
  }
  const payment = await readOptionRefundPayment(tx, target.reservationId);
  if (!payment) return { ok: false, problem: 'RESERVATION_NOT_FOUND' };
  // 고객 취소·무효·다른 옵션 환불이 도는 사이 금액을 정하면 낸 돈보다 많이 돌려줄 수 있다
  if (payment.refundInProgress) return { ok: false, problem: 'REFUND_IN_PROGRESS' };

  const answered = await answerOptionRefundRequest(tx, {
    requestId: request.id,
    refundedOptionIds: answer.refunded.map((option) => option.id),
    rejectedOptionIds: answer.rejected.map((option) => option.id),
    rejectReason,
    answeredBy: input.answeredBy,
    byAdmin: input.byAdmin,
    now,
  });
  if (!answered) return { ok: false, problem: 'NOT_PENDING' };

  const newlyRefunded = answer.refunded.filter((option) => !alreadyRefunded.has(option.id));
  const refundAmount = optionRefundAmount(
    newlyRefunded.reduce((sum, option) => sum + option.amount, 0),
    payment,
  );
  if (newlyRefunded.length > 0) {
    const refunded = new Set([
      ...target.refundedOptionIds,
      ...newlyRefunded.map((option) => option.id),
    ]);
    const skippedOptions = target.orderOptions.filter((option) => refunded.has(option.id));
    await addOptionRequestRefund(tx, {
      reservationId: target.reservationId,
      orderId: payment.orderId,
      requestId: request.id,
      skippedOptionIds: skippedOptions.map((option) => option.id),
      skippedOptionsAmount: skippedOptions.reduce((sum, option) => sum + option.amount, 0),
      refundAmount,
      now,
    });
  }
  return {
    ok: true,
    data: {
      refundAmount,
      refundedOptionNames: answer.refunded.map((option) => option.name),
      rejectedOptionNames: answer.rejected.map((option) => option.name),
      disputeDeadlineAt:
        answer.rejected.length > 0 ? disputeDeadline({ ...target, optionRejectedAt: now }) : null,
    },
  };
}

/**
 * 답을 저장한 뒤(트랜잭션 밖) 바로 환불하고, 거절한 옵션이 있으면 손님에게 이의제기 기한과 같이 알린다.
 * 환불이 끝나지 않아도 답은 그대로이고 정리 작업이 마무리한다
 */
export async function finishOptionRefundAnswer(
  db: Db,
  input: {
    reservationId: string;
    requestId: string;
    answer: SavedOptionRefundAnswer;
    byAdmin: boolean;
    now: Date;
  },
): Promise<void> {
  const { reservationId, requestId, answer } = input;
  if (answer.refundAmount > 0) await runOptionRequestRefund(db, requestId, input.now);
  if (answer.disputeDeadlineAt) {
    notifyOptionRefundRejected(db, {
      reservationId,
      requestId,
      rejectedOptionNames: answer.rejectedOptionNames,
      partly: answer.refundedOptionNames.length > 0,
      disputeDeadlineAt: answer.disputeDeadlineAt,
      byAdmin: input.byAdmin,
    });
  }
}
