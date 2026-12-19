// 전체 점검(A-117, #881) 때문에 쉰 예약 작업을 실행 기록(cron_runs)에서 알아보고, 끝난 뒤 언제 다시 돌릴지 정하는 규칙. 계산만 한다.

import { weekStartOf } from '@/features/weekly-suggest/weekly-suggest';
import { kstDateKey } from '@/lib/time';
import { isQuietHour } from '@/server/notifications/digest';

import { isPaused } from './paused';

/** 정한 때에만 도는 작업. 점검과 겹치면 끝난 뒤 한 번 돌린다. 앞의 것부터 본다(돈이 먼저) */
export const CATCH_UP_JOBS = ['settlement-batch', 'slot-digest', 'weekly-suggest'] as const;
export type CatchUpJob = (typeof CATCH_UP_JOBS)[number];

export type CronRunSummary = { startedAt: Date; summary: unknown };

/**
 * 가장 최근 실행까지 이어서 쉰 구간의 첫 실행과 마지막 실행 시각. 가장 최근 실행이 쉰 것이 아니면 null.
 * runs는 최근 실행부터다
 */
export function trailingPause(runs: readonly CronRunSummary[]): { first: Date; last: Date } | null {
  const ranAt = runs.findIndex((run) => !isPaused(run.summary));
  const paused = ranAt === -1 ? runs : runs.slice(0, ranAt);
  if (paused.length === 0) return null;
  return { first: paused[paused.length - 1].startedAt, last: paused[0].startedAt };
}

/** 가장 최근에 쉰 실행의 시각(그 뒤에 평소처럼 돈 실행이 있어도). 없으면 null. runs는 최근 실행부터다 */
export function lastPausedAt(runs: readonly CronRunSummary[]): Date | null {
  return runs.find((run) => isPaused(run.summary))?.startedAt ?? null;
}

/**
 * 점검이 끝난 지금 쉰 작업을 한 번 돌릴지. pausedAt은 마지막으로 쉰 시각이다.
 * - 정산 묶기: 언제든. 지급일이 어제였어도 작업이 그 지급일로 묶는다(#394)
 * - 새 매물 알림: 같은 날 안에서만. 날이 바뀌었으면 다음 오후 1시 실행이 쉰 날 것까지 모아 보낸다
 * - 주간 권유: 같은 주 안에서만. 지난주 권유는 이미 늦었다
 * 알림 두 가지는 밤 9시~아침 8시에는 돌리지 않고 기다린다
 */
export function shouldCatchUp(job: CatchUpJob, pausedAt: Date, now: Date): boolean {
  switch (job) {
    case 'settlement-batch':
      return true;
    case 'slot-digest':
      return !isQuietHour(now) && kstDateKey(pausedAt) === kstDateKey(now);
    case 'weekly-suggest':
      return !isQuietHour(now) && weekStartOf(pausedAt) === weekStartOf(now);
  }
}
