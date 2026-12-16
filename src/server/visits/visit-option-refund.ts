// 방문 처리 창에서 옵션 환불 신청(S-111 ③, #825)에 같이 답한 뒤 손님에게 보내는 알림. 원장님 처리(record-visit.ts)와
// 운영자 대신 처리(admin-visit.ts)가 같이 쓴다. 저장한 뒤(트랜잭션 밖) 서버에서만 부른다.

import 'server-only';

import type { getDb } from '@/db';
import {
  notifyOptionRefundEscalated,
  notifyOptionRefundRejected,
} from '@/server/notifications/alerts';

import type { VisitOptionRefundAnswer } from './types';

/**
 * 노쇼라서 운영자 확인으로 넘겼으면 그 안내를, 거절한 옵션이 있으면 이의제기 기한과 같이 거절을 알린다.
 * 돌려주는 옵션은 환불이 끝날 때 notifyOptionSkippedRefund가 알려서 여기서 보내지 않는다
 */
export function notifyVisitOptionRefund(
  db: ReturnType<typeof getDb>,
  reservationId: string,
  answer: VisitOptionRefundAnswer | undefined,
  { byAdmin }: { byAdmin: boolean },
): void {
  if (!answer) return;
  const { requestId, rejectedOptionNames, disputeDeadlineAt } = answer;
  if (answer.escalated) {
    notifyOptionRefundEscalated(db, { reservationId, requestId });
  } else if (rejectedOptionNames.length > 0 && disputeDeadlineAt) {
    notifyOptionRefundRejected(db, {
      reservationId,
      requestId,
      rejectedOptionNames,
      partly: answer.refundedOptionNames.length > 0,
      disputeDeadlineAt: new Date(disputeDeadlineAt),
      byAdmin,
    });
  }
}
