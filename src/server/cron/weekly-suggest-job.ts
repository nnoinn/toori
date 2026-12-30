// 매주 월요일 오전 10시에 하는 일: 주간 매물 권유 알림(S-411)을 알림함에 넣고 푸시를 보낸다. 예약 작업 주소(/api/cron/weekly-suggest)와
// 전체 점검이 끝난 뒤 따라잡기·다 보내지 못한 샵 이어 하기(catch-up.ts)가 같이 쓴다. 서버에서만 부른다.

import 'server-only';

import type { getDb } from '@/db';
import { drainPushQueue, sendWeeklySuggestions } from '@/server/notifications';
import { WEEKLY_SUGGEST_CRON_SECONDS } from '@/server/policy/cron';

import { weeklySuggestResume } from './pause-rules';
import { readRecentRuns } from './run-history';
import { runSteps } from './steps';
import type { WeeklySuggestRunSummary } from './summaries';

type Db = ReturnType<typeof getDb>;

/** started는 이 실행이 시작한 때(performance.now)다. 리마인드 작업 뒤에 이어서 돌면 앞에서 쓴 시간을 빼려고 받는다 */
export async function runWeeklySuggestJob(
  db: Db,
  now: Date,
  { started = performance.now() }: { started?: number } = {},
): Promise<WeeklySuggestRunSummary> {
  const hasTime = () => performance.now() - started < WEEKLY_SUGGEST_CRON_SECONDS * 1000;
  return runSteps<WeeklySuggestRunSummary>({
    suggest: async () => {
      // 이번 주에 남긴 샵이 있으면 마지막으로 본 샵 다음부터 한다
      const resume = weeklySuggestResume(await readRecentRuns(db, 'weekly-suggest', now), now);
      return sendWeeklySuggestions(db, now, { after: resume?.after ?? null, hasTime });
    },
    // 알림함에 넣은 뒤 푸시를 보낸다. 다 못 보내면 리마인드 작업이 5분마다 이어서 보낸다
    pushQueue: () => drainPushQueue(db, now, { hasTime }),
  });
}
