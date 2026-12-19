'use server';

// 운영자가 원장님 대신 하는 방문·노쇼 처리와 잘못 누른 노쇼 되돌리기 (#373 ③, 11/16 결정). 운영자 예약 상세(/admin/reservations/[id],
// 강규민)에서 부른다. 모두 운영자만(requireAdmin)이고 사유가 필수다. 처리 기록은 데이터를 바꾸는 같은 트랜잭션에서 남긴다.
//
// - recordVisitAsAdmin: 원장님 함수(recordVisitInTx)를 그 예약의 샵으로 그대로 불러서 결과와 금액이 원장님이 한 것과 같다
//   (시작 전·취소 진행 중·이미 처리함 막기도 같다). 처리 기록 visit.record("결과: 사유"). 노쇼면 손님에게 원장님이 했을 때와 같은
//   노쇼 알림이 가고, 원장님에게는 운영자가 대신 처리했다는 알림이 간다. 방문 완료면 하지 않은 옵션(skippedOptionIds, S-111 ②)을
//   원장님처럼 뺄 수 있고 저장한 뒤 바로 그 금액을 돌려준다. 원장님 알림에 뺀 옵션이 정산에서 빠진다고 적는다(12/10).
//   손님의 옵션 환불 신청(S-111 ③, #825)이 답을 기다리거나 운영자 확인으로 넘어와 있으면 원장님 창처럼 같이 답한다: 신청한 옵션 중
//   뺀 것은 돌려주고 빼지 않은 것은 거절이라 손님에게 보일 사유가 필요하다. 노쇼면 운영자 확인으로 넘긴다. 답은 처리 기록
//   option_refund.answer로도 남긴다
// - reverseNoShowAsAdmin: 노쇼를 방문으로 바꾼다. 확인 중인 이의제기가 있으면 결론으로 하게 막고, 정산에 묶인 뒤에는 막는다.
//   처리 기록 visit.override(이의제기 결론 "노쇼 취소"와 같다). 손님·원장님에게 바로잡혔다는 알림이 간다

import { z } from 'zod';

import { getDb } from '@/db';
import { VISIT_RESULTS, type VisitResult } from '@/db/schema';
import { getRequestNow } from '@/lib/request-time';
import type { Result } from '@/lib/result';
import { recordAdminAction } from '@/server/admin/action-store';
import { toAdminReason } from '@/server/admin/reason';
import { requireAdmin } from '@/server/auth';
import { getPaymentPause, maintenanceFail } from '@/server/maintenance';
import {
  notifyNoShow,
  notifyNoShowReversed,
  notifyVisitRecordedByAdmin,
} from '@/server/notifications/alerts';
import { optionIdsSchema } from '@/server/payments/options';
import { OPTION_REFUND_REJECT_REASON_LIMIT } from '@/server/policy/refund';
import { runOptionSkippedRefund } from '@/server/refunds/option-refund-flow';
import { optionRefundAnswerMemo } from '@/server/refunds/option-refund-request-rules';

import { adminVisitFail } from './admin-errors';
import { readReservationShopId, reverseNoShowInTx } from './admin-visit-store';
import type { RecordedVisit } from './types';
import { notifyVisitOptionRefund } from './visit-option-refund';
import { recordVisitInTx } from './visit-store';

const idSchema = z.uuid();
const resultSchema = z.enum(VISIT_RESULTS);

const rejectReasonSchema = z.string().trim().max(OPTION_REFUND_REJECT_REASON_LIMIT).optional();

/**
 * 원장님 대신 방문 완료·노쇼로 처리한다. 실패 코드는 원장님 처리(recordVisit)와 같고 처리 사유가 비면 REASON_REQUIRED,
 * 환불을 신청한 옵션을 거절하는데 거절 사유가 비면 REJECT_REASON_REQUIRED.
 * 서비스 점검(A-117) 중이면 옵션을 뺀(바로 환불하는) 방문 완료만 MAINTENANCE
 */
export async function recordVisitAsAdmin(input: {
  reservationId: string;
  result: VisitResult;
  reason: string;
  /** 하지 않았다고 뺀 옵션 id(손님이 고른 옵션 중, 방문 완료일 때만). 없으면 빼지 않는다 */
  skippedOptionIds?: string[];
  /** 손님이 환불을 신청한 옵션을 빼지 않아 거절할 때 사유(손님에게 보인다). 거절이 없으면 넘기지 않아도 된다 */
  optionRefundRejectReason?: string;
}): Promise<Result<RecordedVisit>> {
  const auth = await requireAdmin();
  if (!auth.ok) return auth;
  if (!idSchema.safeParse(input?.reservationId).success) {
    return adminVisitFail('RESERVATION_NOT_FOUND');
  }
  const result = resultSchema.safeParse(input?.result);
  if (!result.success) return adminVisitFail('INVALID_INPUT');
  const skipped = optionIdsSchema.optional().safeParse(input?.skippedOptionIds);
  if (!skipped.success) return adminVisitFail('INVALID_INPUT');
  const skippedOptionIds = skipped.data ?? [];
  const rejectReason = rejectReasonSchema.safeParse(input?.optionRefundRejectReason);
  if (!rejectReason.success) return adminVisitFail('INVALID_INPUT');
  const reason = toAdminReason(input?.reason);
  if (!reason.ok) return adminVisitFail(reason.problem);

  const now = await getRequestNow();
  if (skippedOptionIds.length > 0) {
    const pause = await getPaymentPause(now);
    if (pause) return maintenanceFail(pause, now);
  }
  const db = getDb();
  const recorded = await db.transaction(async (tx): Promise<Result<RecordedVisit>> => {
    const shopId = await readReservationShopId(tx, input.reservationId);
    if (!shopId) return adminVisitFail('RESERVATION_NOT_FOUND');
    const visit = await recordVisitInTx(tx, {
      shopId,
      reservationId: input.reservationId,
      result: result.data,
      recordedBy: auth.data.userId,
      now,
      skippedOptionIds,
      optionRefund: {
        answeredBy: auth.data.userId,
        rejectReason: rejectReason.data || null,
        byAdmin: true,
      },
    });
    if (!visit.ok) {
      // 처리 사유는 위에서 봤으므로 여기서 모자란 사유는 손님에게 보일 거절 사유다
      return visit.error.code === 'REASON_REQUIRED'
        ? adminVisitFail('REJECT_REASON_REQUIRED')
        : visit;
    }
    await recordAdminAction(tx, {
      adminId: auth.data.userId,
      action: 'visit.record',
      targetType: 'reservation',
      targetId: input.reservationId,
      memo: `${result.data}: ${reason.reason}`,
    });
    const { optionRefund } = visit.data;
    if (optionRefund && !optionRefund.escalated) {
      await recordAdminAction(tx, {
        adminId: auth.data.userId,
        action: 'option_refund.answer',
        targetType: 'reservation',
        targetId: input.reservationId,
        memo: `${optionRefundAnswerMemo(optionRefund)}: ${reason.reason}`,
      });
    }
    return visit;
  });
  if (recorded.ok) {
    if (result.data === 'no_show') notifyNoShow(db, input.reservationId);
    notifyVisitRecordedByAdmin(db, input.reservationId, result.data, {
      skippedOptionNames: recorded.data.skippedOptionNames,
      rejectedOptionNames: recorded.data.optionRefund?.rejectedOptionNames ?? [],
    });
    notifyVisitOptionRefund(db, input.reservationId, recorded.data.optionRefund, { byAdmin: true });
    // 원장님 처리와 같이 저장한 뒤 바로 돌려준다. 끝내지 못하면 결제 정리 작업이 마무리한다
    if (skippedOptionIds.length > 0) await runOptionSkippedRefund(db, input.reservationId, now);
  }
  return recorded;
}

/** 잘못 누른 노쇼를 방문으로 되돌린다. NOT_NO_SHOW·DISPUTE_OPEN·SETTLEMENT_BUNDLED로 막고 사유가 비면 REASON_REQUIRED */
export async function reverseNoShowAsAdmin(input: {
  reservationId: string;
  reason: string;
}): Promise<Result<{ reservationId: string }>> {
  const auth = await requireAdmin();
  if (!auth.ok) return auth;
  if (!idSchema.safeParse(input?.reservationId).success) {
    return adminVisitFail('RESERVATION_NOT_FOUND');
  }
  const reason = toAdminReason(input?.reason);
  if (!reason.ok) return adminVisitFail(reason.problem);

  const db = getDb();
  const reversed = await db.transaction((tx) =>
    reverseNoShowInTx(tx, {
      reservationId: input.reservationId,
      adminId: auth.data.userId,
      reason: reason.reason,
    }),
  );
  if (reversed.ok) notifyNoShowReversed(db, input.reservationId);
  return reversed;
}
