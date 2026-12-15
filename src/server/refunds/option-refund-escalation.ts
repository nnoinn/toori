// 답하지 않은 옵션 환불 신청 넘기기 (S-111 ③ 4번, #825). 5분마다 도는 리마인드 예약 작업(/api/cron/reminders)이 같이 부른다. 서버에서만 부른다.
// 원장님 답 기한(신청 + 24시간)이 지난 '답 기다림' 신청을 운영자 확인으로 넘기고 손님과 원장님에게 알린다(원장님은 12/15 nnoinn, #863).
// 화면 함수는 이 작업이 돌기 전이라도 답 기한으로 운영자 확인을 판단하므로(currentOptionRefundStatus), 이 작업은 기록과 알림을 맡는다

import 'server-only';

import type { getDb } from '@/db';
import {
  sendOptionRefundEscalated,
  sendOptionRefundUnanswered,
} from '@/server/notifications/alerts';

import { escalateOptionRefundRequest, readDueOptionRefunds } from './option-refund-request-store';

type Db = ReturnType<typeof getDb>;

/** 한 번 실행에서 볼 신청 수. 남은 것은 다음 실행(5분 뒤)이 이어서 한다 */
const BATCH = 200;

export type OptionRefundEscalationSummary = {
  /** 답 기한이 지난 신청 수 */
  due: number;
  /** 운영자 확인으로 넘긴 수 */
  escalated: number;
  /** 그사이 원장님이 답했거나 예약이 끝나 닫혀서 건너뛴 수 */
  skipped: number;
  /** 넘기기 저장 실패 수. 다음 실행이 다시 한다 */
  failed: number;
  /** 넘겼지만 손님이나 원장님 알림이 실패한 신청 수. 다시 보내지 않는다(신청 상태는 예약 상세에 보인다) */
  notifyFailed: number;
};

function logFailure(what: string, requestId: string, error: unknown) {
  console.error(
    `[option-refund] ${what} 실패:`,
    requestId,
    error instanceof Error ? error.name : 'unknown',
  );
}

/** 답 기한이 지난 신청을 하나씩 넘기고, 넘긴 것만 손님과 원장님에게 알린다. 한 건이 실패해도 나머지는 계속한다 */
export async function escalateDueOptionRefunds(
  db: Db,
  now: Date,
): Promise<OptionRefundEscalationSummary> {
  const due = await readDueOptionRefunds(db, { now, limit: BATCH });
  const summary: OptionRefundEscalationSummary = {
    due: due.length,
    escalated: 0,
    skipped: 0,
    failed: 0,
    notifyFailed: 0,
  };
  for (const request of due) {
    try {
      if (!(await escalateOptionRefundRequest(db, { requestId: request.requestId, now }))) {
        summary.skipped += 1;
        continue;
      }
      summary.escalated += 1;
    } catch (error) {
      summary.failed += 1;
      logFailure('운영자 확인으로 넘기기', request.requestId, error);
      continue;
    }
    // 한쪽 알림이 실패해도 다른 쪽은 보낸다
    const failures = (
      await Promise.allSettled([
        sendOptionRefundEscalated(db, request),
        sendOptionRefundUnanswered(db, request),
      ])
    ).filter((result) => result.status === 'rejected');
    if (failures.length > 0) summary.notifyFailed += 1;
    for (const failure of failures) {
      logFailure('운영자 확인 알림', request.requestId, failure.reason);
    }
  }
  return summary;
}
