// 예약 리마인드 (C-602, W17 ①), 합의 후 취소 요청 정리(X-208, #320), 답하지 않은 옵션 환불 신청을 운영자 확인으로 넘기기(S-111 ③, #825),
// 저장은 됐는데 보내지 못한 예약 확정·취소 알림 보내기(#1023 서-13), 이용 만족도 별점 묻기(C-508, #691), 방문 처리 알림·방문 처리를 하지 않은 예약 자동 처리(S-405 ②, #829),
// 첫 매물이 게시된 샵을 파트너로 기록하기(X-210, #1203).
// 예약 작업(src/db/cron/reminders.sql)이 5분마다 부른다.
// CRON_SECRET이 맞을 때만 실행한다. 합의 후 취소 정리·옵션 환불 넘기기·별점 묻기·방문 처리는 알림을 보내야 해서 같은 5분 작업에 붙였다(새 예약 작업 등록 없이).
// 하나가 실패하거나 오래 걸려도 나머지는 하고, 하나라도 실패하면 실행 기록은 실패로 남는다(steps.ts, #1023 서-8).
// 예약 상태와 돈이 걸린 일(취소 정리, 옵션 환불, 방문 자동 처리)을 먼저 하고 알림은 그 뒤에 보낸다.
// 자동 처리는 합의 후 취소 정리 뒤에 해서, 답할 기한이 지난 요청이 먼저 끝난 예약을 이번 실행에서 처리한다.
// 전체 점검(A-117) 중에는 쉬고, 끝난 뒤 첫 실행부터 정한 때에만 도는 다른 작업이 쉬었는지도 보고 대신 돌린다(catch-up.ts).

import { getDb } from '@/db';
import { getRequestNow } from '@/lib/request-time';
import { isCronRequest } from '@/server/cron/auth';
import { catchUpPausedJob } from '@/server/cron/catch-up';
import { CronStepsError } from '@/server/cron/failed-step';
import { lastPausedAt } from '@/server/cron/pause-rules';
import { isPaused } from '@/server/cron/paused';
import { readRecentRuns } from '@/server/cron/run-history';
import { runCronJob } from '@/server/cron/run-job';
import { runSteps } from '@/server/cron/steps';
import type { RemindersSummary } from '@/server/cron/summaries';
import { grantDuePartners } from '@/server/fee-grades';
import {
  drainPushQueue,
  sendDueReminders,
  sendMissedBookingAlerts,
  sendRatingPrompts,
} from '@/server/notifications';
import { REMINDER_CRON_SECONDS } from '@/server/policy/cron';
import { PUSH_QUEUE_CRON_SECONDS } from '@/server/policy/notifications';
import {
  escalateDueOptionRefunds,
  sweepAgreedCancelRequests,
  syncAnswerDeadlines,
} from '@/server/refunds';
import { autoRecordVisits, sendVisitPrompts } from '@/server/visits';

// 푸시를 여러 건 보내므로 넉넉히 둔다. 중간에 끊겨도 다음 실행이 남은 것을 보낸다
export const maxDuration = 60;

export async function POST(request: Request) {
  if (!isCronRequest(request)) {
    return Response.json({ error: 'UNAUTHORIZED' }, { status: 401 });
  }
  const started = performance.now();
  const db = getDb();
  const now = await getRequestNow();
  try {
    // 실행 기록을 남긴다(#373 ⑥). 결과는 보낸 개수·정리한 개수만이다. 값을 더하면 summaries.ts와 운영자 예약 작업 화면 이름표도 고친다
    const result = await runCronJob(db, 'reminders', now, () => runReminderSteps(db, now));
    // 리마인드 작업의 일을 모두 마친 뒤에 한다
    if (!isPaused(result)) await catchUpPausedJob(db, now, { started });
    return Response.json(result);
  } catch (error) {
    // 일부가 실패해도 쉰 작업은 따라잡는다(정산 묶기가 밀리지 않게). 시간이 다 됐으면 5분 뒤 실행이 한다
    if (error instanceof CronStepsError && !error.timedOut) {
      await catchUpPausedJob(db, now, { started });
    }
    throw error;
  }
}

/** 적은 순서대로 한다. 예약 상태와 돈이 걸린 일이 먼저다 */
function runReminderSteps(db: ReturnType<typeof getDb>, now: Date): Promise<RemindersSummary> {
  // 답 기한이 지난 것을 정리하기 전에, 점검으로 막힌 시간만큼 기한을 늦춘다(A-117). 두 일이 같이 기다리고 한 번만 한다.
  // 늦추지 못했으면 두 일도 하지 않는다. 아직 답할 시간이 남은 요청을 끝내 버릴 수 있다
  const started = performance.now();
  const within = (seconds: number) => () => performance.now() - started < seconds * 1000;
  let synced: Promise<unknown> | undefined;
  const deadlinesSynced = () => (synced ??= syncAnswerDeadlines(db));
  return runSteps<RemindersSummary>({
    agreedCancels: async () => {
      await deadlinesSynced();
      return sweepAgreedCancelRequests(db, now);
    },
    optionRefunds: async () => {
      await deadlinesSynced();
      return escalateDueOptionRefunds(db, now);
    },
    autoVisits: () => autoRecordVisits(db, now),
    // 확정·취소를 모르는 사람에게 먼저 알리고 리마인드를 보낸다. 점검으로 쉰 동안의 것도 보낸다
    missedAlerts: () => sendMissedBookingAlerts(db, now),
    reminders: async () => {
      // 점검 중에 보낼 때가 지난 리마인드는 보내지 않는다(A-117)
      const missedUntil = lastPausedAt(await readRecentRuns(db, 'reminders', now));
      return sendDueReminders(db, now, { missedUntil, hasTime: within(REMINDER_CRON_SECONDS) });
    },
    ratingPrompts: () => sendRatingPrompts(db, now),
    visitPrompts: () => sendVisitPrompts(db, now),
    // 첫 매물이 게시된 샵을 파트너로 기록한다(X-210). 그사이 들어온 예약은 확정할 때 기록하므로 늦어져도 수수료는 같다
    partners: () => grantDuePartners(db, now),
    // 여러 사람에게 보내는 알림의 남은 푸시. 많으면 오래 걸려서 맨 뒤에 하고, 다 못 보내면 다음 실행이 이어서 보낸다
    pushQueue: () => drainPushQueue(db, now, { hasTime: within(PUSH_QUEUE_CRON_SECONDS) }),
  });
}
