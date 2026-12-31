// 전체 점검(A-117)으로 쉰 작업 따라잡기. 5분마다 도는 리마인드 작업이 끝에 부른다(새 예약 작업 등록 없이). 서버에서만 부른다.
// 정산 묶기·새 매물 알림·주간 권유의 가장 최근 실행이 쉰 것이면 한 번 돌리고, 그 작업의 실행 기록으로 남긴다.
// 셋 다 시간이 모자라 남긴 것이 있을 때도 다시 돌려서 이어서 한다. 정산은 그 지급일과 다음 날, 새 매물 알림은 같은 날,
// 주간 권유는 같은 주 안에서다(SETTLE-22·NOTI-28·NOTI-30, #1023 서-18·서-20).
// 주간 권유는 통째로 실패해도(기록이 아예 없는 것 포함) 그날 안에 처음부터 다시 돌린다. 다음 차례가 일주일 뒤라서다(NOTI-30, 12/29 nnoinn).
// 5분·10분마다 도는 작업은 다음 차례가 밀린 것까지 처리해서 여기서 하지 않는다.
// 한 번에 하나만 한다. 리마인드 작업과 시간(60초)을 같이 쓰기 때문이다. 나머지는 5분 뒤에 한다.
// 성공하면 그 작업의 신호도 보낸다(OPS-45). 다시 해서 됐는데 경고 메일이 오지 않게 한다.
// 실패하면 로그와 그 작업의 실패 기록만 남긴다. 정산 묶기와 새 매물 알림은 평소 실패했을 때와 같게 다음 차례가 처리한다.

import 'server-only';

import type { getDb } from '@/db';

import { sendCronHeartbeat } from './heartbeat';
import {
  CATCH_UP_JOBS,
  type CatchUpJob,
  type CronRunResult,
  settlementResume,
  shouldCatchUp,
  shouldContinueDigest,
  shouldContinueWeeklySuggest,
  trailingPause,
} from './pause-rules';
import { readRecentRuns } from './run-history';
import { recordCronRun } from './run-log';
import { runSettlementBatchJob } from './settlement-batch-job';
import { runSlotDigestJob } from './slot-digest-job';
import { runWeeklySuggestJob } from './weekly-suggest-job';

type Db = ReturnType<typeof getDb>;

/** started는 리마인드 작업이 시작한 때, runs는 그 작업의 지난 실행(최근 것부터)이다 */
type Turn = { started: number; runs: readonly CronRunResult[] };

const RUN: Record<CatchUpJob, (db: Db, now: Date, turn: Turn) => Promise<unknown>> = {
  'settlement-batch': (db, now, { started, runs }) =>
    runSettlementBatchJob(db, now, { started, after: settlementResume(runs, now)?.after ?? null }),
  // 두 알림은 이어서 할 곳을 스스로 찾는다
  'slot-digest': (db, now, { started }) => runSlotDigestJob(db, now, { started }),
  'weekly-suggest': (db, now, { started }) => runWeeklySuggestJob(db, now, { started }),
};

/** 쉬지 않았어도 앞 차례가 남긴 것이 있어서(주간 권유는 통째로 실패한 날에도) 다시 돌릴지 */
const HAS_LEFT: Record<CatchUpJob, (runs: readonly CronRunResult[], now: Date) => boolean> = {
  'settlement-batch': (runs, now) => settlementResume(runs, now) !== null,
  'slot-digest': shouldContinueDigest,
  'weekly-suggest': shouldContinueWeeklySuggest,
};

/**
 * 점검으로 쉬었거나 다 하지 못한(주간 권유는 통째로 실패한 것도) 작업 하나를 돌리고 그 이름을 돌려준다. 돌릴 것이 없으면 null.
 * started는 리마인드 작업이 시작한 때(performance.now)다. 남은 시간만큼만 일하게 넘긴다
 */
export async function catchUpPausedJob(
  db: Db,
  now: Date,
  { started }: { started: number },
): Promise<CatchUpJob | null> {
  for (const job of CATCH_UP_JOBS) {
    const runs = await readRecentRuns(db, job, now);
    const pause = trailingPause(runs);
    const due = pause ? shouldCatchUp(job, pause.last, now) : HAS_LEFT[job](runs, now);
    if (!due) continue;
    try {
      await recordCronRun(db, job, now, () => RUN[job](db, now, { started, runs }));
      await sendCronHeartbeat(job);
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
