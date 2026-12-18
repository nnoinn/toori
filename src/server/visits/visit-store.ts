// 방문·노쇼 처리 저장 (DB, 연결 #11, #130, S-405·S-406). 서버에서만 부른다.
// 화면이 부르는 'use server' 함수(record-visit.ts)가 원장님 로그인·입력을 확인한 뒤 이 함수를 트랜잭션 안에서 부른다.
// 'use server' 파일에서 내보내는 함수는 화면에서 바로 부를 수 있으므로, tx를 받고 권한 확인이 없는 함수는 여기에 둔다.

import 'server-only';

import { and, eq, inArray, sql } from 'drizzle-orm';

import type { getDb } from '@/db';
import {
  orders,
  refunds,
  type ReservationStatus,
  reservations,
  slots,
  type VisitResult,
} from '@/db/schema';
import { ok, type Result } from '@/lib/result';
import { type DesignerScope, ownDesignerCondition } from '@/server/auth/designer-scope';
import { disputeDeadline } from '@/server/disputes/rules';
import {
  currentOptionRefundStatus,
  isOpenOptionRefund,
  type OptionRefundAnswer,
  optionRefundVisitAnswer,
} from '@/server/refunds/option-refund-request-rules';
import {
  answerOptionRefundRequest,
  escalateOptionRefundRequest,
  readOptionRefundRequests,
  readOptionRefundRequestTarget,
} from '@/server/refunds/option-refund-request-store';
import { CANCEL_REFUND_REASONS } from '@/server/refunds/refund-store';

import { visitFail } from './errors';
import { pickSkippedOptions, type SkippedOptions, visitBlockReason } from './rules';
import type { RecordedVisit, VisitOptionRefundAnswer } from './types';

type Db = Pick<ReturnType<typeof getDb>, 'select' | 'update' | 'insert'>;

/**
 * 이 샵의 예약을 방문 완료·노쇼로 처리한다. 트랜잭션 안에서 부른다.
 * 예약·매물 줄을 잠그고(FOR UPDATE) 상태를 본 뒤 바꿔서, 동시에 두 번 눌러도 한 번만 처리되고 두 번째는 ALREADY_RECORDED다.
 * 처리하면 예약은 이용 완료 + 방문 결과·처리 시각·처리한 사람(자동 처리면 비움, #829), 매물은 '완료'.
 * 손님 취소·합의 후 취소·원장님 귀책 취소의 환불이 진행 중이면 막는다(CANCEL_IN_PROGRESS). 합의 후 취소는 시작 뒤에도 할 수 있어서,
 * 환불이 도는 사이 방문 처리가 끼면 돈은 돌아갔는데 예약이 '완료'로 남을 수 있다(#320)
 * 방문 완료면 원장님이 하지 않았다고 뺀 옵션(S-111 ②, #659)을 같이 남기고, 돌려줄 돈이 있으면 진행 중(requested) 옵션 환불 기록을
 * 같은 트랜잭션에서 넣는다. 포트원 환불은 저장한 뒤 runOptionSkippedRefund가 한다(고를 것 1 (가)). 뺀 옵션이 틀리면 INVALID_INPUT
 * 원장님 방문 완료 창(optionRefund를 넘김)이면 답을 기다리는 손님 옵션 환불 신청(S-111 ③)에 같이 답한다: 방문 완료면 신청한 옵션 중
 * 뺀 것은 돌려주고(돈은 위 옵션 환불에 같이 든다) 다시 체크한 것은 거절(사유 없으면 REASON_REQUIRED), 노쇼면 운영자 확인으로 넘긴다.
 * 운영자 대신 처리(optionRefund.byAdmin)도 같고, 운영자 확인으로 넘어온 신청에도 같이 답한다(S-111 ③ 4번).
 * 자동 처리는 optionRefund를 넘기지 않아 신청을 건드리지 않는다(🟡 3번, 12/13)
 * 정산 내역(settlement_items)은 결제 수수료율이 정해진 뒤(W15·W20) 처리된 예약에서 만든다
 */
export async function recordVisitInTx(
  tx: Db,
  input: {
    shopId: string;
    /** 원장님 화면에서 처리하는 계정. 디자이너면 자기 디자이너의 예약만 찾는다(S-415). 운영자·자동 처리는 넘기지 않는다 */
    member?: DesignerScope;
    reservationId: string;
    result: VisitResult;
    /** 처리한 원장님·운영자(profiles.id). null이면 자동 처리(서비스 시작 24시간 뒤, #829): 처리한 사람이 빈 방문 처리는 자동이다 */
    recordedBy: string | null;
    /** 서버 시각. 시작 전인지 보는 기준이자 처리 시각 */
    now: Date;
    /** 하지 않았다고 뺀 옵션 id(손님이 고른 옵션 중). 비우거나 넘기지 않으면 빼지 않는다. 노쇼에는 넣을 수 없다 */
    skippedOptionIds?: readonly string[];
    /**
     * 방문 완료 창: 답을 기다리는 옵션 환불 신청에 같이 답한다. 답한 계정과 거절 사유(앞뒤 공백 뺀 것, 없으면 null),
     * 운영자가 대신 답하는지
     */
    optionRefund?: { answeredBy: string; rejectReason: string | null; byAdmin: boolean };
  },
): Promise<Result<RecordedVisit>> {
  const [target] = await tx
    .select({
      status: reservations.status,
      visitResult: reservations.visitResult,
      slotId: reservations.slotId,
      startAt: slots.startAt,
    })
    .from(reservations)
    .innerJoin(slots, eq(slots.id, reservations.slotId))
    .where(
      and(
        eq(reservations.id, input.reservationId),
        eq(slots.shopId, input.shopId),
        (globalThis as { __mutant?: string }).__mutant === 'visit-no-designer'
          ? undefined
          : input.member && ownDesignerCondition(input.member, slots.designerId),
      ),
    )
    .for('update');
  // 남의 샵·다른 디자이너 예약도 '없음'으로 답해서 있는지조차 알려주지 않는다
  if (!target) return visitFail('RESERVATION_NOT_FOUND');

  const blocked = visitBlockReason(
    {
      // DB의 check 제약이 정해진 값만 허용한다
      status: target.status as ReservationStatus,
      visitResult: target.visitResult as VisitResult | null,
      startAt: target.startAt,
    },
    input.now,
  );
  if (blocked) return visitFail(blocked);
  // 취소 환불과 예약 무효(A-108)는 예약 줄을 잠근 뒤 진행 중 기록을 넣으므로, 같은 줄을 잠근 지금 보면 겹치지 않는다
  const [pending] = await tx
    .select({ id: refunds.id })
    .from(refunds)
    .where(
      and(
        eq(refunds.reservationId, input.reservationId),
        inArray(refunds.reason, [...CANCEL_REFUND_REASONS, 'void']),
        eq(refunds.status, 'requested'),
      ),
    )
    .limit(1);
  if (pending) return visitFail('CANCEL_IN_PROGRESS');

  const skipped = await readSkippedOptions(tx, input);
  if (!skipped) return visitFail('INVALID_INPUT');
  const answering = input.optionRefund
    ? await planOptionRefundAnswer(tx, {
        ...input,
        skippedOptionIds: skipped.optionIds,
        byAdmin: input.optionRefund.byAdmin,
      })
    : null;
  if (
    answering?.answer.kind === 'answer' &&
    answering.answer.rejected.length > 0 &&
    !input.optionRefund?.rejectReason
  ) {
    return visitFail('REASON_REQUIRED');
  }

  await tx
    .update(reservations)
    .set({
      status: 'completed',
      visitResult: input.result,
      visitRecordedAt: input.now,
      visitRecordedBy: input.recordedBy,
      skippedOptionIds: skipped.optionIds,
      skippedOptionsAmount: skipped.optionsAmount,
    })
    .where(eq(reservations.id, input.reservationId));
  if (skipped.orderId && skipped.refundAmount > 0) {
    // 예약 줄을 잠근 채 진행 중 환불이 없음을 봤고 다른 환불도 예약 줄을 잠근 뒤 넣으므로 겹치지 않는다.
    // 옵션 환불은 예약 하나에 하나다(refunds_option_skipped_unique). 방문 처리가 한 번이라 두 번 넣을 일이 없다
    await tx.insert(refunds).values({
      orderId: skipped.orderId,
      reservationId: input.reservationId,
      reason: 'option_skipped',
      status: 'requested',
      band: null,
      penaltyRate: 0,
      refundAmount: skipped.refundAmount,
      penaltyAmount: 0,
      createdAt: input.now,
    });
  }
  // 노쇼도 매물은 '완료'다(노쇼는 매물 상태가 아니라 예약에 기록한다, S-405)
  await tx.update(slots).set({ status: 'completed' }).where(eq(slots.id, target.slotId));
  const optionRefund =
    answering && input.optionRefund
      ? await saveOptionRefundAnswer(tx, {
          ...answering,
          ...input.optionRefund,
          result: input.result,
          startAt: target.startAt,
          now: input.now,
        })
      : undefined;

  return ok({
    reservationId: input.reservationId,
    visitResult: input.result,
    recordedAt: input.now.toISOString(),
    skippedOptionNames: skipped.optionNames,
    ...(optionRefund && { optionRefund }),
  });
}

/** 방문 처리 때 답할 신청과 답. 원장님은 답 기한 전인 신청만, 운영자는 운영자 확인으로 넘어온 신청도. 없으면 null */
async function planOptionRefundAnswer(
  tx: Db,
  input: {
    reservationId: string;
    result: VisitResult;
    now: Date;
    skippedOptionIds: readonly string[];
    byAdmin: boolean;
  },
): Promise<{
  requestId: string;
  answer: { kind: 'escalate' } | ({ kind: 'answer' } & OptionRefundAnswer);
} | null> {
  const requests = await readOptionRefundRequests(tx, input.reservationId);
  // 답 기한이 지난 신청은 운영자 확인이라 원장님 답으로 바꾸지 않는다(넘기는 작업이 넘긴다)
  const open = requests.find((request) => {
    const status = currentOptionRefundStatus(request, input.now);
    return input.byAdmin ? isOpenOptionRefund(status) : status === 'pending';
  });
  if (!open) return null;
  const target = await readOptionRefundRequestTarget(tx, input.reservationId);
  if (!target) return null;
  return {
    requestId: open.id,
    answer: optionRefundVisitAnswer({
      result: input.result,
      orderOptions: target.orderOptions,
      requestedOptionIds: open.items.map((item) => item.optionId),
      skippedOptionIds: input.skippedOptionIds,
    }),
  };
}

/** 방문 처리 때 정한 답을 신청에 남긴다. 그 사이 신청이 바뀌었으면(넘어감) 남기지 않고 undefined */
async function saveOptionRefundAnswer(
  tx: Db,
  input: {
    requestId: string;
    answer: { kind: 'escalate' } | ({ kind: 'answer' } & OptionRefundAnswer);
    answeredBy: string;
    rejectReason: string | null;
    byAdmin: boolean;
    result: VisitResult;
    startAt: Date;
    now: Date;
  },
): Promise<VisitOptionRefundAnswer | undefined> {
  if (input.answer.kind === 'escalate') {
    const escalated = await escalateOptionRefundRequest(tx, input);
    if (!escalated) return undefined;
    return {
      requestId: input.requestId,
      escalated: true,
      refundedOptionNames: [],
      rejectedOptionNames: [],
      disputeDeadlineAt: null,
    };
  }
  const { refunded, rejected } = input.answer;
  const answered = await answerOptionRefundRequest(tx, {
    requestId: input.requestId,
    refundedOptionIds: refunded.map((option) => option.id),
    rejectedOptionIds: rejected.map((option) => option.id),
    rejectReason: input.rejectReason,
    answeredBy: input.answeredBy,
    byAdmin: input.byAdmin,
    now: input.now,
  });
  if (!answered) return undefined;
  const deadline =
    rejected.length > 0
      ? disputeDeadline({
          status: 'completed',
          startAt: input.startAt,
          visitResult: input.result,
          visitRecordedAt: input.now,
          cancelledAt: null,
          optionRejectedAt: input.now,
        })
      : null;
  return {
    requestId: input.requestId,
    escalated: false,
    refundedOptionNames: refunded.map((option) => option.name),
    rejectedOptionNames: rejected.map((option) => option.name),
    disputeDeadlineAt: deadline?.toISOString() ?? null,
  };
}

/**
 * 뺀 옵션을 주문(손님이 고른 옵션·실제 결제액·이미 돌려준 금액)과 맞춰 본다. 뺄 수 없으면 null.
 * 빼지 않으면 주문을 읽지 않는다(지금까지의 방문 처리와 같다)
 */
async function readSkippedOptions(
  tx: Db,
  input: { reservationId: string; result: VisitResult; skippedOptionIds?: readonly string[] },
): Promise<(SkippedOptions & { orderId: string | null }) | null> {
  const skippedOptionIds = input.skippedOptionIds ?? [];
  if (skippedOptionIds.length === 0) {
    return { orderId: null, optionIds: [], optionNames: [], optionsAmount: 0, refundAmount: 0 };
  }
  const [order] = await tx
    .select({
      orderId: orders.id,
      orderOptions: orders.extraOptions,
      paidAmount: orders.amount,
      refundedAmount: sql<number>`coalesce((select sum(r.refund_amount) from ${refunds} r where r.order_id = ${orders.id} and r.status = 'done'), 0)::int`,
    })
    .from(reservations)
    .innerJoin(orders, eq(orders.id, reservations.orderId))
    .where(eq(reservations.id, input.reservationId));
  if (!order) return null;
  const skipped = pickSkippedOptions({ ...order, result: input.result, skippedOptionIds });
  return skipped && { ...skipped, orderId: order.orderId };
}
