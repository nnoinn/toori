// 예약 작업의 지난 실행 읽기(A-117). 전체 점검 때문에 쉰 실행이 있는지 볼 때(pause-rules.ts)와, 자주 도는 작업에서 하루 한 번 할 일을
// 이미 끝냈는지 볼 때(payment-reconcile-job.ts) 쓴다. 서버에서만 부른다.

import 'server-only';

import { and, desc, eq, gte, lt, sql } from 'drizzle-orm';

import type { getDb } from '@/db';
import { type CronJob, cronRuns } from '@/db/schema';

import type { CronRunResult } from './pause-rules';

type DbReader = Pick<ReturnType<typeof getDb>, 'select'>;

/** 볼 실행 수. 5분마다 도는 리마인드의 지난 4시간, 하루 한 번 도는 작업의 지난 50일(기록은 30일만 남는다) */
const RECENT_RUNS = 50;

/** before보다 먼저 시작한 실행을 최근 것부터 읽는다. 도는 중이거나 실패한 실행은 summary가 null이고, 끝난 기록이 없으면 ok도 null이다 */
export async function readRecentRuns(
  db: DbReader,
  job: CronJob,
  before: Date,
): Promise<CronRunResult[]> {
  return db
    .select({ startedAt: cronRuns.startedAt, summary: cronRuns.summary, ok: cronRuns.ok })
    .from(cronRuns)
    .where(and(eq(cronRuns.job, job), lt(cronRuns.startedAt, before)))
    .orderBy(desc(cronRuns.startedAt))
    .limit(RECENT_RUNS);
}

/**
 * 여러 일을 묶은 작업(steps.ts)에서 그 일 하나를 since 뒤에 끝낸 실행이 있는지. 같은 실행의 다른 일이 실패했어도 그 일을 했으면 끝낸 것이다.
 * 실패했거나(stepError) 시간이 모자라 남긴 것(postponed)은 끝낸 것이 아니다
 */
export async function hasFinishedStep(
  db: DbReader,
  input: { job: CronJob; step: string; since: Date },
): Promise<boolean> {
  const result = sql`${cronRuns.summary} -> ${input.step}::text`;
  const [row] = await db
    .select({ id: cronRuns.id })
    .from(cronRuns)
    .where(
      and(
        eq(cronRuns.job, input.job),
        gte(cronRuns.startedAt, input.since),
        sql`${result} is not null`,
        sql`${result} -> 'stepError' is null`,
        sql`${result} -> 'postponed' is null`,
      ),
    )
    .limit(1);
  return row !== undefined;
}
