// 예약 작업 주소(src/app/api/cron/*)가 작업을 돌리는 공통 길(A-117, #373 ⑥). 서버에서만 부른다.
// 전체 점검 중이면 일하지 않고 바로 끝나고, 쉬었다는 기록만 남긴다. 기록이 성공이라 운영자 화면에 "작업이 늦어요" 경고가 뜨지 않는다.
// '결제만 멈춤'은 여기서 막지 않는다. 포트원을 부르는 결제 정리만 스스로 그 부분을 쉰다.
// 성공하면 투리 밖에서 지켜보는 서비스에 신호를 보낸다(heartbeat.ts, OPS-45). 쉰 것도 성공이라 신호를 보내고, 실패하면 보내지 않는다.
// 새 작업 주소가 이 함수를 빠뜨리면 tests/config/maintenance-full.test.ts가 실패한다.

import 'server-only';

import type { getDb } from '@/db';
import type { CronJob } from '@/db/schema';
import { getPaymentPause } from '@/server/maintenance';

import { sendCronHeartbeat } from './heartbeat';
import type { CronPaused } from './paused';
import { recordCronRun } from './run-log';

export async function runCronJob<T>(
  db: ReturnType<typeof getDb>,
  job: CronJob,
  now: Date,
  run: () => Promise<T>,
): Promise<T | CronPaused> {
  const result = await recordCronRun(db, job, now, async () =>
    (await getPaymentPause(now))?.mode === 'full' ? ({ paused: true } as const) : run(),
  );
  await sendCronHeartbeat(job);
  return result;
}
