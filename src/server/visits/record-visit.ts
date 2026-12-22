'use server';

// 방문·노쇼 처리 (S-405·S-406, 연결 #11, #130). 원장님 예약 상세의 '방문 완료'·'노쇼' 버튼(정민석 O14)에서 부른다.
// 화면에서는 '@/server/visits/record-visit'에서 가져온다. 버튼을 보여줄지는 '@/server/visits/rules'의 canRecordVisit.
// 누르기 전 확인 창("처리하면 바꿀 수 없어요")은 화면에서 띄운다(10/29 결정). 처리한 뒤 원장님은 바꿀 수 없고 운영자가 고친다(A-104).
// 노쇼로 처리하면 고객에게 reservation.no_show 알림(W16). TODO(#15 W15·W20): 정산 내역 한 줄(방문 sale, 노쇼 no_show)
// 방문 완료 때 하지 않은 옵션을 빼면(skippedOptionIds, S-111 ②, #659) 저장한 뒤 바로 그 금액을 돌려준다(고를 것 1 (가)).
// 환불 결과를 기다리거나 실패해도 방문 처리는 그대로 성공이고, 진행 중 기록이 남아 정리 작업이 마무리한다
// 손님이 받지 않은 옵션 환불을 신청해 답을 기다리면(S-111 ③, #825) 방문 완료 창에서 같이 답한다: 신청한 옵션을 뺀 채 처리하면 돌려주고,
// 다시 체크하면 거절이라 사유(optionRefundRejectReason)가 필요하다(12/11 결정). 노쇼면 신청을 운영자 확인으로 넘긴다(🟡 2번, 12/13)

import { z } from 'zod';

import { getDb } from '@/db';
import { VISIT_RESULTS } from '@/db/schema';
import { getRequestNow } from '@/lib/request-time';
import type { Result } from '@/lib/result';
import { requireMember } from '@/server/auth';
import { getPaymentPause, maintenanceFail } from '@/server/maintenance';
import { notifyNoShow } from '@/server/notifications/alerts';
import { optionIdsSchema } from '@/server/payments/options';
import { OPTION_REFUND_REJECT_REASON_LIMIT } from '@/server/policy/refund';
import { runOptionSkippedRefund } from '@/server/refunds/option-refund-flow';
import { recordShopActions } from '@/server/shop-actions';

import { visitFail } from './errors';
import type { RecordedVisit, VisitResult } from './types';
import { notifyVisitOptionRefund } from './visit-option-refund';
import { recordVisitInTx } from './visit-store';

const resultSchema = z.enum(VISIT_RESULTS);
const rejectReasonSchema = z.string().trim().max(OPTION_REFUND_REJECT_REASON_LIMIT).optional();

/**
 * 내 샵 예약을 방문 완료(visited)·노쇼(no_show)로 처리한다. 샵에 연결된 모두가 부르고, 디자이너는 자기 디자이너의 예약만이다
 * (다른 디자이너·'정하지 않음' 예약은 RESERVATION_NOT_FOUND, S-415). 시작 시각 전이면 TOO_EARLY, 이미 처리했으면 ALREADY_RECORDED.
 * skippedOptionIds는 방문 완료일 때만 넣을 수 있고 손님이 고른 옵션 id여야 한다(아니면 INVALID_INPUT).
 * 답을 기다리는 옵션 환불 신청이 있으면 같이 답하고, 신청한 옵션을 빼지 않았는데 사유가 없으면 REASON_REQUIRED.
 * 서비스 점검(A-117) 중이면 옵션을 뺀(바로 환불하는) 방문 완료만 MAINTENANCE. 빼지 않은 방문·노쇼 처리는 받는다.
 * 처리하면 샵 작업 기록(reservation.visit)이 같이 남는다(S-415 MEMBER-18). 운영자 대신 처리와 자동 처리는 이 함수를 쓰지 않아 남지 않는다
 */
export async function recordVisit(input: {
  reservationId: string;
  result: VisitResult;
  /** 하지 않았다고 뺀 옵션 id(손님이 고른 옵션 중). 없으면 빼지 않는다 */
  skippedOptionIds?: string[];
  /** 손님이 환불을 신청한 옵션을 다시 체크해(서비스했다고 해) 거절할 때 사유(1,000자까지). 거절이 없으면 넘기지 않아도 된다 */
  optionRefundRejectReason?: string;
}): Promise<Result<RecordedVisit>> {
  const auth = await requireMember();
  if (!auth.ok) return auth;
  const reservationId = z.uuid().safeParse(input?.reservationId);
  if (!reservationId.success) return visitFail('RESERVATION_NOT_FOUND');
  const result = resultSchema.safeParse(input?.result);
  if (!result.success) return visitFail('INVALID_INPUT');
  const skipped = optionIdsSchema.optional().safeParse(input?.skippedOptionIds);
  if (!skipped.success) return visitFail('INVALID_INPUT');
  const skippedOptionIds = skipped.data ?? [];
  const rejectReason = rejectReasonSchema.safeParse(input?.optionRefundRejectReason);
  if (!rejectReason.success) return visitFail('INVALID_INPUT');

  const now = await getRequestNow();
  if (skippedOptionIds.length > 0) {
    const pause = await getPaymentPause(now);
    if (pause) return maintenanceFail(pause, now);
  }
  const db = getDb();
  const recorded = await db.transaction(async (tx) => {
    const saved = await recordVisitInTx(tx, {
      shopId: auth.data.shopId,
      member: auth.data,
      reservationId: reservationId.data,
      result: result.data,
      recordedBy: auth.data.userId,
      now,
      skippedOptionIds,
      optionRefund: {
        answeredBy: auth.data.userId,
        rejectReason: rejectReason.data || null,
        byAdmin: false,
      },
    });
    {
      const optionRefund = saved.ok ? saved.data.optionRefund : undefined;
      await recordShopActions(tx, auth.data, [
        {
          action: 'reservation.visit',
          targetId: reservationId.data,
          detail: {
            result: result.data,
            skippedOptionIds,
            // 답을 기다리던 옵션 환불 신청에 같이 답했으면(노쇼면 운영자 확인으로 넘겼으면) 그 신청
            ...(optionRefund && {
              optionRefundRequestId: optionRefund.requestId,
              rejectedOptionCount: optionRefund.rejectedOptionNames.length,
              escalated: optionRefund.escalated,
            }),
          },
        },
      ]);
    }
    return saved;
  });
  if (recorded.ok && result.data === 'no_show') notifyNoShow(db, reservationId.data);
  if (recorded.ok) {
    notifyVisitOptionRefund(db, reservationId.data, recorded.data.optionRefund, { byAdmin: false });
  }
  if (recorded.ok && skippedOptionIds.length > 0) {
    await runOptionSkippedRefund(db, reservationId.data, now);
  }
  return recorded;
}
