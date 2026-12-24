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
import { canHandleDesigner, type MemberAuth, requireCustomer, requireMember } from '@/server/auth';
import { extendByPauses, getPaymentPause, maintenanceFail } from '@/server/maintenance';
import { notifyOptionRefundRequested } from '@/server/notifications/alerts';
import { optionIdsSchema } from '@/server/payments/options';
import { OPTION_REFUND_REJECT_REASON_LIMIT } from '@/server/policy/refund';
import { recordShopActions } from '@/server/shop-actions';

import { answerOptionRefundInTx, finishOptionRefundAnswer } from './option-refund-answer';
import { optionRefundRequestFail } from './option-refund-request-errors';
import {
  optionRefundAnswerBlockReason,
  optionRefundAnswerDueAt,
  optionRefundBlockReason,
  optionRefundDeadline,
  optionRefundHistory,
  pickRequestOptions,
  requestableOptions,
} from './option-refund-request-rules';
import {
  insertOptionRefundRequest,
  OPTION_REFUND_OPEN_UNIQUE,
  readOptionRefundRequests,
  type OptionRefundRequestTargetRow,
  readOptionRefundRequestTarget,
} from './option-refund-request-store';
import type {
  AnsweredOptionRefund,
  OptionRefundStatusView,
  OwnerOptionRefundRequestView,
  RequestedOptionRefund,
} from './option-refund-request-types';
import { toOptionRefundView } from './option-refund-request-view';

const idSchema = z.uuid();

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
    latest: requests[0] ? toOptionRefundView(requests[0], target, now) : null,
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
      // 점검으로 답할 수 없는 시간은 빼고 센다(A-117, 12/23). 뒤에 켜거나 바꾼 점검은 syncAnswerDeadlines가 맞춘다
      const answerDueAt = await extendByPauses(tx, now, optionRefundAnswerDueAt(now));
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

/** 이 계정이 답할 수 있는 예약인지: 내 샵 예약이고, 디자이너면 자기 디자이너의 예약(방문 처리 recordVisit와 같다, S-415) */
function canAnswer(
  member: MemberAuth,
  target: Pick<OptionRefundRequestTargetRow, 'shopId' | 'designerId'>,
): boolean {
  return target.shopId === member.shopId && canHandleDesigner(member, target.designerId);
}

/**
 * 원장님 예약 상세·방문 완료 창: 내 샵 예약의 가장 최근 신청. 신청한 적 없으면 null.
 * 방문 완료 창은 status가 pending인 신청의 옵션을 체크가 풀린 채로 연다(12/11 결정)
 */
export async function getOptionRefundRequest(
  reservationId: string,
): Promise<Result<OwnerOptionRefundRequestView | null>> {
  const auth = await requireMember();
  if (!auth.ok) return auth;
  if (!idSchema.safeParse(reservationId).success) {
    return optionRefundRequestFail('RESERVATION_NOT_FOUND');
  }
  const db = getDb();
  const target = await readOptionRefundRequestTarget(db, reservationId);
  if (!target || !canAnswer(auth.data, target)) {
    return optionRefundRequestFail('RESERVATION_NOT_FOUND');
  }
  const [latest] = await readOptionRefundRequests(db, reservationId);
  if (!latest) return ok(null);
  const now = await getRequestNow();
  return ok({
    ...toOptionRefundView(latest, target, now),
    answeredByAdmin: latest.answeredByAdmin,
  });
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
 * 거절한 옵션이 있으면 손님에게 이의제기 기한과 같이 알린다. 답하면 샵 작업 기록(reservation.option_refund)이 같이 남는다(S-415 MEMBER-18).
 * 서비스 점검(A-117) 중이면 하나라도 돌려주는 답은 MAINTENANCE(신청은 그대로). 모두 거절하는 답은 받는다
 */
export async function respondOptionRefund(input: {
  reservationId: string;
  requestId: string;
  /** 돌려줄 옵션 id(신청한 옵션 중). 빈 목록이면 모두 거절이다 */
  refundOptionIds: string[];
  /** 거절 사유. 거절한 옵션이 있을 때 필요하다 */
  rejectReason?: string;
}): Promise<Result<AnsweredOptionRefund>> {
  const auth = await requireMember();
  if (!auth.ok) return auth;
  if (!idSchema.safeParse(input?.reservationId).success) {
    return optionRefundRequestFail('RESERVATION_NOT_FOUND');
  }
  const parsed = respondSchema.safeParse(input);
  if (!parsed.success) return optionRefundRequestFail('INVALID_INPUT');
  const { reservationId, requestId, refundOptionIds } = parsed.data;
  const rejectReason = parsed.data.rejectReason || null;

  const now = await getRequestNow();
  if (refundOptionIds.length > 0) {
    const pause = await getPaymentPause(now);
    if (pause) return maintenanceFail(pause, now);
  }
  const db = getDb();
  const saved = await db.transaction(async (tx) => {
    const target = await readOptionRefundRequestTarget(tx, reservationId, { lock: true });
    // 남의 샵·다른 디자이너 예약도 '없음'으로 답해서 있는지조차 알려주지 않는다
    if (!target || !canAnswer(auth.data, target)) {
      return optionRefundRequestFail('RESERVATION_NOT_FOUND');
    }
    const request = (await readOptionRefundRequests(tx, reservationId)).find(
      (row) => row.id === requestId,
    );
    if (!request) return optionRefundRequestFail('INVALID_INPUT');
    const blocked = optionRefundAnswerBlockReason(target, request, now);
    if (blocked) return optionRefundRequestFail(blocked);
    const answered = await answerOptionRefundInTx(tx, {
      target,
      request,
      refundOptionIds,
      rejectReason,
      answeredBy: auth.data.userId,
      byAdmin: false,
      now,
    });
    if (answered.ok) {
      await recordShopActions(tx, auth.data, [
        {
          action: 'reservation.option_refund',
          targetId: reservationId,
          detail: {
            requestId,
            refundOptionIds,
            rejectedOptionCount: answered.data.rejectedOptionNames.length,
            refundAmount: answered.data.refundAmount,
          },
        },
      ]);
      return ok(answered.data);
    }
    return optionRefundRequestFail(
      answered.problem === 'REJECT_REASON_REQUIRED' ? 'REASON_REQUIRED' : answered.problem,
    );
  });
  if (!saved.ok) return saved;

  await finishOptionRefundAnswer(db, {
    reservationId,
    requestId,
    answer: saved.data,
    byAdmin: false,
    now,
  });
  const { refundAmount, refundedOptionNames, rejectedOptionNames } = saved.data;
  return ok({ refundAmount, refundedOptionNames, rejectedOptionNames });
}
