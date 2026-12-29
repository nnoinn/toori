'use server';

// 원장님 예약 상세의 방문 완료·노쇼 처리 (O14, S-405·S-406, 연결 #11·#130)와 합의 후 취소 요청 (S-410, 연결 #19, #301),
// 원장님 사정 취소 뒤 같이 마감된 매물 [다시 열기] (S-110, 연결 21, #787).
// 저장은 강규민 recordVisit·requestAgreedCancel·reopenSameTimeAfterOwnerFault가 한다(내 샵 예약인지, 지금 할 수 있는지를 서버가 다시 본다).
// 여기서는 [다시 열기]를 원장님이나 매니저가 눌렀는지 보고(S-415, MEMBER-23), 처리한 뒤 화면을 새로 고친다.

import { refresh } from 'next/cache';

import { getDb } from '@/db';
import { getRequestNow } from '@/lib/request-time';
import { ok, type Result } from '@/lib/result';
import { isUuid } from '@/lib/uuid';
import { requireManager } from '@/server/auth';
import { requestAgreedCancel } from '@/server/refunds/agreed-cancel';
import { respondOptionRefund } from '@/server/refunds/option-refund-request';
import type { AnsweredOptionRefund } from '@/server/refunds/option-refund-request-types';
import type { RequestedAgreedCancel } from '@/server/refunds/agreed-cancel-types';
import {
  readSameTimeReopen,
  reopenSameTimeAfterOwnerFault,
  type SameTimeReopenState,
} from '@/server/slots/same-time';
import { recordShopActions } from '@/server/shop-actions';
import { recordVisit } from '@/server/visits/record-visit';
import type { RecordedVisit, VisitResult } from '@/server/visits/types';

import { agreedCancelFailShowsNewState } from './cancel-request';
import { optionRefundFailShowsNewState } from './option-refund-answer';
import { visitFailShowsNewState } from './reservation-detail';

/**
 * 예약을 방문 완료(visited)·노쇼(no_show)로 처리한다. 처리한 뒤에는 원장님이 바꿀 수 없다.
 * skippedOptionIds는 방문 완료 창에서 체크를 푼(하지 않은) 옵션(S-111 ②)이다. 손님이 고른 옵션인지, 노쇼가 아닌지는 recordVisit이 다시 본다.
 * 손님의 옵션 환불 신청(S-111 ③)을 기다리면 같이 답한다: 신청한 옵션을 다시 체크했으면 optionRefundRejectReason이 거절 사유다
 */
export async function recordReservationVisit(
  reservationId: string,
  result: VisitResult,
  skippedOptionIds: string[] = [],
  optionRefundRejectReason?: string,
): Promise<Result<RecordedVisit>> {
  const recorded = await recordVisit({
    reservationId,
    result,
    skippedOptionIds,
    ...(optionRefundRejectReason ? { optionRefundRejectReason } : {}),
  });
  // 처리했거나, 그 사이 다른 곳에서 처리·취소됐으면 화면을 지금 상태로 다시 받는다
  if (recorded.ok || visitFailShowsNewState(recorded.error.code)) refresh();
  return recorded;
}

/**
 * 방문 처리한 뒤 손님의 받지 않은 옵션 환불 신청에 옵션마다 답한다(S-111 ③, 강규민 respondOptionRefund).
 * 신청한 옵션 중 refundOptionIds에 없는 것은 거절이고 사유가 필요하다. 권한·상태·점검은 서버가 다시 본다
 */
export async function respondReservationOptionRefund(input: {
  reservationId: string;
  requestId: string;
  refundOptionIds: string[];
  rejectReason?: string;
}): Promise<Result<AnsweredOptionRefund>> {
  const answered = await respondOptionRefund(input);
  // 답했거나, 그 사이 답했거나 운영자 확인으로 넘어갔으면 화면을 지금 상태로 다시 받는다
  if (answered.ok || optionRefundFailShowsNewState(answered.error.code)) refresh();
  return answered;
}

/** 손님과 합의 후 취소를 요청한다(S-410). 손님이 24시간 안에 앱에서 동의해야 취소된다 */
export async function requestReservationAgreedCancel(input: {
  reservationId: string;
  reason: string;
  reasonText: string | null;
}): Promise<Result<RequestedAgreedCancel>> {
  const requested = await requestAgreedCancel(input);
  // 요청했거나, 그 사이 다른 요청이 생겼거나 예약이 바뀌었으면 화면을 지금 상태(요청 상태 카드)로 다시 받는다
  if (requested.ok || agreedCancelFailShowsNewState(requested.error.code)) refresh();
  return requested;
}

/** [다시 열기]를 눌렀을 때 결과. 열었으면 실제로 연 매물 수와 풀린 시간대 수를 준다 */
export type SameTimeReopenResult =
  SameTimeReopenState | { status: 'reopened'; slotCount: number; windowCount: number };

/**
 * 원장님 사정으로 취소한 예약(내 샵의 것)의 [다시 열기] 상태. 취소를 마친 창이 다시 열지 물을지 정할 때 부른다.
 * 원장님과 매니저만 부른다. 남의 샵 예약이나 모양이 틀린 id는 not_owner_fault다(있는지도 알려 주지 않는다)
 */
export async function readOwnerFaultReopen(
  reservationId: string,
): Promise<Result<SameTimeReopenState>> {
  const auth = await requireManager();
  if (!auth.ok) return auth;
  if (!isUuid(reservationId)) return ok({ status: 'not_owner_fault' });
  return ok(
    await readSameTimeReopen(getDb(), {
      reservationId,
      shopId: auth.data.shopId,
      now: await getRequestNow(),
    }),
  );
}

/**
 * 원장님 사정 취소 뒤 같이 마감된 매물을 다시 열고, 그 시간대에서 막아 둔 시간을 푼다(S-110, SAME-05·07).
 * 원장님과 매니저가 한다. 내 샵 예약이고 시작 전일 때 한 번만 연다(두 번 눌러도 한 번).
 * 열었을 때만 누가 했는지 샵 작업 기록(reservation.reopen)이 남는다(MEMBER-18).
 * 화면을 새로 받지는 않는다: 예약 상세 카드는 연 결과를 그 자리에 보여 주고, 취소를 마친 창은 연 뒤 예약 상세를 다시 받는다
 */
export async function reopenOwnerFaultSameTime(
  reservationId: string,
): Promise<Result<SameTimeReopenResult>> {
  const auth = await requireManager();
  if (!auth.ok) return auth;
  if (!isUuid(reservationId)) return ok({ status: 'not_owner_fault' });
  const shopId = auth.data.shopId;
  const now = await getRequestNow();
  return ok(
    await getDb().transaction(async (tx) => {
      const result = await reopenSameTimeAfterOwnerFault(tx, { reservationId, shopId, now });
      if (result.status === 'reopened') {
        const { slotCount, windowCount } = result;
        await recordShopActions(tx, auth.data, [
          {
            action: 'reservation.reopen',
            targetId: reservationId,
            detail: { slotCount, windowCount },
          },
        ]);
      }
      return result;
    }),
  );
}
