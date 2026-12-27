// 전체 점검(A-117)으로 쉰 작업 따라잡기. 5분마다 도는 리마인드 작업이 끝에 부른다(새 예약 작업 등록 없이). 서버에서만 부른다.
// 정산 묶기·새 매물 알림·주간 권유의 가장 최근 실행이 쉰 것이면 한 번 돌리고, 그 작업의 실행 기록으로 남긴다.
// 새 매물 알림은 시간이 모자라 남긴 사람이 있을 때도 같은 날 안에 다시 돌려서 이어서 한다(NOTI-28, #1023 서-18).
// 5분·10분마다 도는 작업은 다음 차례가 밀린 것까지 처리해서 여기서 하지 않는다.
// 한 번에 하나만 한다. 리마인드 작업과 시간(60초)을 같이 쓰기 때문이다. 나머지는 5분 뒤에 한다.
// 실패하면 로그와 그 작업의 실패 기록만 남기고 다시 하지 않는다. 평소 실패했을 때와 같게 다음 차례가 처리한다.

import 'server-only';

import type { getDb } from '@/db';
import { sendWeeklySuggestions } from '@/server/notifications';
import { PAYMENT_FEE_RATE } from '@/server/policy';
import { runSettlementBatch } from '@/server/settlements/batch';

import {
  CATCH_UP_JOBS,
  type CatchUpJob,
  shouldCatchUp,
  shouldContinueDigest,
  trailingPause,
} from './pause-rules';
import { readRecentRuns } from './run-history';
import { recordCronRun } from './run-log';
import { runSlotDigestJob } from './slot-digest-job';

type Db = ReturnType<typeof getDb>;

const RUN: Record<CatchUpJob, (db: Db, now: Date, time: { started: number }) => Promise<unknown>> =
  {
    'settlement-batch': (db, now) =>
      runSettlementBatch(db, { now, paymentFeeRate: PAYMENT_FEE_RATE }),
    'slot-digest': runSlotDigestJob,
    'weekly-suggest': (db, now) => sendWeeklySuggestions(db, now),
  };

/**
 * 점검으로 쉬었거나 다 하지 못한 작업 하나를 돌리고 그 이름을 돌려준다. 돌릴 것이 없으면 null.
 * started는 리마인드 작업이 시작한 때(performance.now)다. 남은 시간만큼만 일하게 넘긴다
 */
export async function catchUpPausedJob(
  db: Db,
  now: Date,
  time: { started: number },
): Promise<CatchUpJob | null> {
  for (const job of CATCH_UP_JOBS) {
    const runs = await readRecentRuns(db, job, now);
    const pause = trailingPause(runs);
    const due = pause
      ? shouldCatchUp(job, pause.last, now)
      : job === 'slot-digest' && shouldContinueDigest(runs, now);
    if (!due) continue;
    try {
      await recordCronRun(db, job, now, () => RUN[job](db, now, time));
    } catch (error) {
      console.error(
        '[cron] 쉬었거나 남긴 작업을 다시 돌리다 실패:',
        job,
        error instanceof Error ? error.name : 'unknown',
      );
    }
    return job;
  }
  return null;
}
