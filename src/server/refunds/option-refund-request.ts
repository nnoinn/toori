'use server';

// 받지 않은 옵션 환불 신청(S-111 ③, #825 12/11 함수 모양). 손님 내 예약 상세(정찬형)와 원장님 예약 상세·방문 완료 창(정민석)에서 부른다.
// 화면에서는 '@/server/refunds/option-refund-request'에서 가져오고, 모양·실패 문구는 '-types'·'-errors' 파일에서 가져온다.
//
// - 손님은 서비스 시작 뒤부터 이의제기 접수 기한 안에 고른 옵션 중 받지 않은 것을 신청한다. 원장님에게 알림이 가고 답 기한은 24시간 뒤다
// - 돌려준 옵션·거절된 옵션·답을 기다리는 신청에 든 옵션은 다시 신청할 수 없다(🟡 1번). 답을 기다리는 신청은 예약 하나에 하나다
// - 원장님은 방문 처리 뒤 예약 상세에서 옵션마다 돌려주거나 거절한다(respondOptionRefund, 거절은 사유 필수). 방문 처리 전이면 방문 완료 창에서
//   답한다(recordVisit, 12/11). 돌려주면 방문 처리 때 뺀 옵션처럼 예약의 돌려준 옵션에 더하고 바로 환불하며, 거절하면 손님에게 이의제기 기한과 알린다
// - 24시간이 지나면 운영자 확인으로 넘긴다(option-refund-escalation.ts). 답을 기다리는 동안은 이의제기 중처럼 정산하지 않고
//   (settlements/settle-query.ts disputeHoldColumns) 손님은 탈퇴할 수 없다. 거절하면 이의제기 접수 기한이 거절한 때부터 다시 센다

import { z } from 'zod';

import { getDb } from '@/db';
import { violatedConstraint } from '@/lib/db-error';
import { getRequestNow } from '@/lib/request-time';
import { ok, type Result } from '@/lib/result';
import { requireCustomer, requireOwner } from '@/server/auth';
import { disputeDeadline } from '@/server/disputes/rules';
import {
  notifyOptionRefundRejected,
  notifyOptionRefundRequested,
} from '@/server/notifications/alerts';
import { optionIdsSchema } from '@/server/payments/options';
import { OPTION_REFUND_REJECT_REASON_LIMIT } from '@/server/policy/refund';

import { runOptionRequestRefund } from './option-refund-flow';

import { optionRefundRequestFail } from './option-refund-request-errors';
import {
  currentOptionRefundStatus,
  optionRefundAmount,
  optionRefundAnswerBlockReason,
  optionRefundAnswerDueAt,
  optionRefundBlockReason,
  optionRefundDeadline,
  optionRefundHistory,
  pickRequestOptions,
  requestableOptions,
  splitOptionRefundAnswer,
} from './option-refund-request-rules';
import {
  addOptionRequestRefund,
  answerOptionRefundRequest,
  insertOptionRefundRequest,
  OPTION_REFUND_OPEN_UNIQUE,
  type OptionRefundRequestRow,
  type OptionRefundRequestTargetRow,
  readOptionRefundPayment,
  readOptionRefundRequests,
  readOptionRefundRequestTarget,
} from './option-refund-request-store';
import type {
  AnsweredOptionRefund,
  OptionRefundRequestView,
  OptionRefundStatusView,
  OwnerOptionRefundRequestView,
  RequestedOptionRefund,
} from './option-refund-request-types';

const idSchema = z.uuid();

/** 저장된 신청을 화면 모양으로. 옵션 이름·금액은 주문에 복사된 줄에서 가져오고 주문 순서로 둔다 */
function toView(
  request: OptionRefundRequestRow,
  target: OptionRefundRequestTargetRow,
  now: Date,
): OptionRefundRequestView {
  const results = new Map(request.items.map((item) => [item.optionId, item.result]));
  return {
    id: request.id,
    requestedAt: request.requestedAt.toISOString(),
    answerDueAt: request.answerDueAt.toISOString(),
    status: currentOptionRefundStatus(request, now),
    options: target.orderOptions
      .filter((option) => results.has(option.id))
      .map((option) => ({
        id: option.id,
        name: option.name,
        amount: option.amount,
        result: results.get(option.id) ?? null,
      })),
    rejectReason: request.rejectReason,
    answeredAt: request.answeredAt?.toISOString() ?? null,
  };
}

/**
 * 손님 내 예약 상세: 지금 옵션 환불을 신청할 수 있는지, 못 하면 그 이유, 신청할 수 있는 옵션, 가장 최근 신청. 내 예약만.
 * 신청할 수 없으면 requestableOptions는 비운다
 */
export async function getOptionRefundStatus(
  reservationId: string,
): Promise<Result<OptionRefundStatusView>> {
  const auth = await requireCustomer();
  if (!auth.ok) return auth;
  if (!idSchema.safeParse(reservationId).success) {
    return optionRefundRequestFail('RESERVATION_NOT_FOUND');
  }
  const db = getDb();
  const target = await readOptionRefundRequestTarget(db, reservationId);
  // 남의 예약도 '없음'으로 답해서 있는지조차 알려주지 않는다
  if (!target || target.customerId !== auth.data.customerId) {
    return optionRefundRequestFail('RESERVATION_NOT_FOUND');
  }

  const now = await getRequestNow();
  const requests = await readOptionRefundRequests(db, reservationId);
  const history = optionRefundHistory(requests);
  const blockedReason = optionRefundBlockReason(target, history, now);
  const deadline = optionRefundDeadline(target);
  return ok({
    canRequest: blockedReason === null,
    blockedReason,
    deadlineAt: deadline?.toISOString() ?? null,
    requestableOptions: blockedReason === null ? requestableOptions(target, history) : [],
    latest: requests[0] ? toView(requests[0], target, now) : null,
    serverNow: now.toISOString(),
  });
}

const requestSchema = z.object({ reservationId: z.uuid(), optionIds: optionIdsSchema });

/**
 * 손님 [옵션 환불 신청]. 예약 줄을 잠그고 신청할 수 있는지 다시 본 뒤 넣어서, 동시에 두 번 눌러도 신청은 하나다.
 * 신청할 수 없으면 그 이유(getOptionRefundStatus의 blockedReason과 같은 코드), 고른 옵션이 틀리면 INVALID_OPTIONS.
 * 넣은 뒤 원장님에게 알린다
 */
export async function requestOptionRefund(input: {
  reservationId: string;
  optionIds: string[];
}): Promise<Result<RequestedOptionRefund>> {
  const auth = await requireCustomer();
  if (!auth.ok) return auth;
  if (!idSchema.safeParse(input?.reservationId).success) {
    return optionRefundRequestFail('RESERVATION_NOT_FOUND');
  }
  const parsed = requestSchema.safeParse(input);
  if (!parsed.success) return optionRefundRequestFail('INVALID_OPTIONS');
  const { reservationId, optionIds } = parsed.data;

  const now = await getRequestNow();
  const db = getDb();
  let saved: Result<RequestedOptionRefund & { optionNames: string[] }>;
  try {
    saved = await db.transaction(async (tx) => {
      const target = await readOptionRefundRequestTarget(tx, reservationId, { lock: true });
      if (!target || target.customerId !== auth.data.customerId) {
        return optionRefundRequestFail('RESERVATION_NOT_FOUND');
      }
      const history = optionRefundHistory(await readOptionRefundRequests(tx, reservationId));
      const blocked = optionRefundBlockReason(target, history, now);
      if (blocked) return optionRefundRequestFail(blocked);
      const picked = pickRequestOptions(requestableOptions(target, history), optionIds);
      if (!picked) return optionRefundRequestFail('INVALID_OPTIONS');
      const answerDueAt = optionRefundAnswerDueAt(now);
      const requestId = await insertOptionRefundRequest(tx, {
        reservationId,
        optionIds: picked.map((option) => option.id),
        requestedAt: now,
        answerDueAt,
      });
      return ok({
        requestId,
        answerDueAt: answerDueAt.toISOString(),
        optionNames: picked.map((option) => option.name),
      });
    });
  } catch (error) {
    // 예약 줄을 잠가서 겹치지 않지만, 혹시 다른 길로 답을 기다리는 신청이 먼저 들어갔으면 제약이 막는다
    if (violatedConstraint(error) === OPTION_REFUND_OPEN_UNIQUE) {
      return optionRefundRequestFail('REQUEST_PENDING');
    }
    throw error;
  }
  if (!saved.ok) return saved;
  const { optionNames, ...requested } = saved.data;
  notifyOptionRefundRequested(db, {
    reservationId,
    requestId: requested.requestId,
    optionNames,
  });
  return ok(requested);
}

/**
 * 원장님 예약 상세·방문 완료 창: 내 샵 예약의 가장 최근 신청. 신청한 적 없으면 null.
 * 방문 완료 창은 status가 pending인 신청의 옵션을 체크가 풀린 채로 연다(12/11 결정)
 */
export async function getOptionRefundRequest(
  reservationId: string,
): Promise<Result<OwnerOptionRefundRequestView | null>> {
  const auth = await requireOwner();
  if (!auth.ok) return auth;
  if (!idSchema.safeParse(reservationId).success) {
    return optionRefundRequestFail('RESERVATION_NOT_FOUND');
  }
  const db = getDb();
  const target = await readOptionRefundRequestTarget(db, reservationId);
  if (!target || target.shopId !== auth.data.shopId) {
    return optionRefundRequestFail('RESERVATION_NOT_FOUND');
  }
  const [latest] = await readOptionRefundRequests(db, reservationId);
  if (!latest) return ok(null);
  const now = await getRequestNow();
  return ok({ ...toView(latest, target, now), answeredByAdmin: latest.answeredByAdmin });
}

const respondSchema = z.object({
  reservationId: z.uuid(),
  requestId: z.uuid(),
  refundOptionIds: optionIdsSchema,
  rejectReason: z.string().trim().max(OPTION_REFUND_REJECT_REASON_LIMIT).optional(),
});

/**
 * 원장님 예약 상세의 [돌려주기]/[거절]: 방문 처리 뒤 답을 기다리는 신청에 옵션마다 답한다(12/11). 신청한 옵션 중 refundOptionIds에 없는
 * 것은 거절이고, 하나라도 거절하면 rejectReason(1,000자까지)이 필요하다(REASON_REQUIRED). 권한은 방문 처리(recordVisit)와 같다.
 * 예약 줄을 잠그고 다시 본 뒤 저장해서, 동시에 두 번 눌러도 한 번만 답한다(두 번째는 NOT_PENDING).
 * 돌려주는 옵션은 예약의 돌려준 옵션에 더하고 바로 환불한다(결과를 기다리거나 실패해도 답은 그대로이고 정리 작업이 마무리한다).
 * 거절한 옵션이 있으면 손님에게 이의제기 기한과 같이 알린다
 */
export async function respondOptionRefund(input: {
  reservationId: string;
  requestId: string;
  /** 돌려줄 옵션 id(신청한 옵션 중). 빈 목록이면 모두 거절이다 */
  refundOptionIds: string[];
  /** 거절 사유. 거절한 옵션이 있을 때 필요하다 */
  rejectReason?: string;
}): Promise<Result<AnsweredOptionRefund>> {
  const auth = await requireOwner();
  if (!auth.ok) return auth;
  if (!idSchema.safeParse(input?.reservationId).success) {
    return optionRefundRequestFail('RESERVATION_NOT_FOUND');
  }
  const parsed = respondSchema.safeParse(input);
  if (!parsed.success) return optionRefundRequestFail('INVALID_INPUT');
  const { reservationId, requestId, refundOptionIds } = parsed.data;
  const rejectReason = parsed.data.rejectReason || null;

  const now = await getRequestNow();
  const db = getDb();
  const saved = await db.transaction(async (tx) => {
    const target = await readOptionRefundRequestTarget(tx, reservationId, { lock: true });
    // 남의 샵 예약도 '없음'으로 답해서 있는지조차 알려주지 않는다
    if (!target || target.shopId !== auth.data.shopId) {
      return optionRefundRequestFail('RESERVATION_NOT_FOUND');
    }
    const request = (await readOptionRefundRequests(tx, reservationId)).find(
      (row) => row.id === requestId,
    );
    if (!request) return optionRefundRequestFail('INVALID_INPUT');
    const blocked = optionRefundAnswerBlockReason(target, request, now);
    if (blocked) return optionRefundRequestFail(blocked);
    const answer = splitOptionRefundAnswer(
      target.orderOptions,
      request.items.map((item) => item.optionId),
      refundOptionIds,
    );
    if (!answer) return optionRefundRequestFail('INVALID_INPUT');
    if (answer.rejected.length > 0 && !rejectReason) {
      return optionRefundRequestFail('REASON_REQUIRED');
    }
    const payment = await readOptionRefundPayment(tx, reservationId);
    if (!payment) return optionRefundRequestFail('RESERVATION_NOT_FOUND');
    // 고객 취소·무효·다른 옵션 환불이 도는 사이 금액을 정하면 낸 돈보다 많이 돌려줄 수 있다
    if (payment.refundInProgress) return optionRefundRequestFail('REFUND_IN_PROGRESS');

    const answered = await answerOptionRefundRequest(tx, {
      requestId,
      refundedOptionIds: answer.refunded.map((option) => option.id),
      rejectedOptionIds: answer.rejected.map((option) => option.id),
      rejectReason,
      answeredBy: auth.data.userId,
      now,
    });
    if (!answered) return optionRefundRequestFail('NOT_PENDING');
    const refundAmount = optionRefundAmount(
      answer.refunded.reduce((sum, option) => sum + option.amount, 0),
      payment,
    );
    if (answer.refunded.length > 0) {
      const refunded = new Set([
        ...target.refundedOptionIds,
        ...answer.refunded.map((option) => option.id),
      ]);
      const skippedOptions = target.orderOptions.filter((option) => refunded.has(option.id));
      await addOptionRequestRefund(tx, {
        reservationId,
        orderId: payment.orderId,
        requestId,
        skippedOptionIds: skippedOptions.map((option) => option.id),
        skippedOptionsAmount: skippedOptions.reduce((sum, option) => sum + option.amount, 0),
        refundAmount,
        now,
      });
    }
    return ok({
      refundAmount,
      refundedOptionNames: answer.refunded.map((option) => option.name),
      rejectedOptionNames: answer.rejected.map((option) => option.name),
      disputeDeadlineAt:
        answer.rejected.length > 0 ? disputeDeadline({ ...target, optionRejectedAt: now }) : null,
    });
  });
  if (!saved.ok) return saved;

  const { disputeDeadlineAt, ...result } = saved.data;
  if (result.refundAmount > 0) await runOptionRequestRefund(db, requestId, now);
  if (disputeDeadlineAt) {
    notifyOptionRefundRejected(db, {
      reservationId,
      requestId,
      rejectedOptionNames: result.rejectedOptionNames,
      partly: result.refundedOptionNames.length > 0,
      disputeDeadlineAt,
    });
  }
  return ok(result);
}
