'use server';

// 운영자 확인으로 넘어온 옵션 환불 신청에 운영자가 대신 답한다(S-111 ③ 4번, #825 12/13 nnoinn). 운영자 예약 상세
// (/admin/reservations/[id], 강규민)에서 부른다. 운영자만(requireAdmin)이고 처리 사유가 필수다.
//
// - 저장은 원장님 답과 같은 함수(answerOptionRefundInTx)라 옵션마다의 결과·금액·정산이 같다
// - 거절 사유(rejectReason)는 손님과 원장님에게 보이고, 처리 사유(reason)는 운영자 처리 기록에만 남는다
// - 답은 처리 기록 option_refund.answer와 같은 트랜잭션에서 남긴다. 저장한 뒤 바로 환불하고 손님과 원장님에게 알린다

import { z } from 'zod';

import { getDb } from '@/db';
import { getRequestNow } from '@/lib/request-time';
import { ok, type Result } from '@/lib/result';
import { recordAdminAction } from '@/server/admin/action-store';
import { toAdminReason } from '@/server/admin/reason';
import { requireAdmin } from '@/server/auth';
import { notifyOptionRefundAnsweredByAdmin } from '@/server/notifications/alerts';
import { optionIdsSchema } from '@/server/payments/options';
import { OPTION_REFUND_REJECT_REASON_LIMIT } from '@/server/policy/refund';

import { adminOptionRefundFail } from './admin-option-refund-errors';
import { answerOptionRefundInTx, finishOptionRefundAnswer } from './option-refund-answer';
import { adminOptionRefundBlockReason, canRefundOptions } from './option-refund-request-rules';
import {
  readOptionRefundRequests,
  readOptionRefundRequestTarget,
} from './option-refund-request-store';
import type { AnsweredOptionRefund } from './option-refund-request-types';

const idSchema = z.uuid();
const answerSchema = z.object({
  reservationId: z.uuid(),
  requestId: z.uuid(),
  refundOptionIds: optionIdsSchema,
  rejectReason: z.string().trim().max(OPTION_REFUND_REJECT_REASON_LIMIT).optional(),
});

/**
 * 넘어온 신청에 옵션마다 답한다. 신청한 옵션 중 refundOptionIds에 없는 것은 거절이다(이미 돌려준 옵션은 넣지 않아도 돌려줌).
 * 예약 줄을 잠그고 다시 봐서, 두 운영자가 같이 눌러도 한 번만 답한다(두 번째는 NOT_OPEN)
 */
export async function answerOptionRefundAsAdmin(input: {
  reservationId: string;
  requestId: string;
  /** 돌려줄 옵션 id(신청한 옵션 중). 빈 목록이면 모두 거절이다 */
  refundOptionIds: string[];
  /** 거절 사유(손님에게 보인다). 거절한 옵션이 있을 때 필요하다 */
  rejectReason?: string;
  /** 처리 사유(운영자 처리 기록에만 남는다) */
  reason: string;
}): Promise<Result<AnsweredOptionRefund>> {
  const auth = await requireAdmin();
  if (!auth.ok) return auth;
  if (!idSchema.safeParse(input?.reservationId).success) {
    return adminOptionRefundFail('RESERVATION_NOT_FOUND');
  }
  const parsed = answerSchema.safeParse(input);
  if (!parsed.success) return adminOptionRefundFail('INVALID_INPUT');
  const reason = toAdminReason(input.reason);
  if (!reason.ok) return adminOptionRefundFail(reason.problem);
  const { reservationId, requestId, refundOptionIds } = parsed.data;

  const now = await getRequestNow();
  const db = getDb();
  const saved = await db.transaction(async (tx) => {
    const target = await readOptionRefundRequestTarget(tx, reservationId, { lock: true });
    if (!target) return adminOptionRefundFail('RESERVATION_NOT_FOUND');
    const request = (await readOptionRefundRequests(tx, reservationId)).find(
      (row) => row.id === requestId,
    );
    if (!request) return adminOptionRefundFail('INVALID_INPUT');
    const blocked = adminOptionRefundBlockReason(target, request, now);
    if (blocked) return adminOptionRefundFail(blocked);
    if (refundOptionIds.length > 0 && !canRefundOptions(target)) {
      return adminOptionRefundFail('NO_SHOW');
    }
    const answered = await answerOptionRefundInTx(tx, {
      target,
      request,
      refundOptionIds,
      rejectReason: parsed.data.rejectReason || null,
      answeredBy: auth.data.userId,
      byAdmin: true,
      now,
    });
    if (!answered.ok) {
      return adminOptionRefundFail(
        answered.problem === 'NOT_PENDING' ? 'NOT_OPEN' : answered.problem,
      );
    }
    await recordAdminAction(tx, {
      adminId: auth.data.userId,
      action: 'option_refund.answer',
      targetType: 'reservation',
      targetId: reservationId,
      memo: `${answerMemo(answered.data)}: ${reason.reason}`,
    });
    return ok(answered.data);
  });
  if (!saved.ok) return saved;

  await finishOptionRefundAnswer(db, {
    reservationId,
    requestId,
    answer: saved.data,
    byAdmin: true,
    now,
  });
  const { refundAmount, refundedOptionNames, rejectedOptionNames } = saved.data;
  notifyOptionRefundAnsweredByAdmin(db, {
    reservationId,
    requestId,
    refundedOptionNames,
    rejectedOptionNames,
  });
  return ok({ refundAmount, refundedOptionNames, rejectedOptionNames });
}

/** 처리 기록의 결과 부분. 예: "돌려줌 기장 추가 · 거절 클리닉, 파츠" */
function answerMemo(answer: AnsweredOptionRefund): string {
  return [
    answer.refundedOptionNames.length > 0 && `돌려줌 ${answer.refundedOptionNames.join(', ')}`,
    answer.rejectedOptionNames.length > 0 && `거절 ${answer.rejectedOptionNames.join(', ')}`,
  ]
    .filter(Boolean)
    .join(' · ');
}
