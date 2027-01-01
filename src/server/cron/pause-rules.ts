// 전체 점검(A-117, #881) 때문에 쉰 예약 작업을 실행 기록(cron_runs)에서 알아보고, 끝난 뒤 언제 다시 돌릴지 정하는 규칙. 계산만 한다.
// 새 매물 알림·주간 권유·정산 묶기가 시간이 모자라 남긴 것을 이어서 할지도 여기서 정한다(NOTI-28·NOTI-30·SETTLE-22, #1023 서-18·서-20).
// 주간 권유가 통째로 실패한 날 다시 할지도 정한다(NOTI-30, 12/29 nnoinn).

import { weekStartOf } from '@/features/weekly-suggest/weekly-suggest';
import { addHours, kstDateKey, startOfKstDay } from '@/lib/time';
import { isQuietHour } from '@/server/notifications/digest';
import { CRON_RUN_TIMEOUT_MINUTES, WEEKLY_SUGGEST_HOUR } from '@/server/policy/cron';
import { payoutDateToBatch } from '@/server/settlements/batch-rules';

import { isFailedStep } from './failed-step';
import { isPaused } from './paused';

/** 정한 때에만 도는 작업. 점검과 겹치면 끝난 뒤 한 번 돌린다. 앞의 것부터 본다(돈이 먼저) */
export const CATCH_UP_JOBS = ['settlement-batch', 'slot-digest', 'weekly-suggest'] as const;
export type CatchUpJob = (typeof CATCH_UP_JOBS)[number];

export type CronRunSummary = { startedAt: Date; summary: unknown };

/** 실행 기록 하나와 성공 여부. 끝난 기록이 없으면(도는 중이거나 중간에 끊김) ok가 null이다 */
export type CronRunResult = CronRunSummary & { ok: boolean | null };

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

/** 작업 안의 일 하나가 남긴 결과. 쉬었거나, 실패했거나, 도는 중이면 null */
function stepResult(summary: unknown, step: string): Record<string, unknown> | null {
  if (typeof summary !== 'object' || summary === null) return null;
  const result = (summary as Record<string, unknown>)[step];
  if (typeof result !== 'object' || result === null || isFailedStep(result)) return null;
  return result as Record<string, unknown>;
}

/** 일 하나가 다음 차례로 넘긴 수. 결과가 없으면 알 수 없어서 null */
function leftOf(
  summary: unknown,
  step: 'digest' | 'consentRecheck' | 'feeGradeNotices' | 'suggest',
): number | null {
  const result = stepResult(summary, step);
  if (!result) return null;
  return typeof result.left === 'number' ? result.left : 0;
}

/**
 * 오늘 새 매물 알림 작업이 시간이 모자라 남긴 사람이 있어서 이어서 할지. 밤 9시가 지나면 하지 않는다.
 * 이어서 하던 실행이 실패했거나 끊겼으면 그 앞의 실행을 본다. runs는 최근 실행부터다
 */
export function shouldContinueDigest(runs: readonly CronRunSummary[], now: Date): boolean {
  if (isQuietHour(now)) return false;
  const today = runs.filter((run) => kstDateKey(run.startedAt) === kstDateKey(now));
  for (const step of ['digest', 'consentRecheck', 'feeGradeNotices'] as const) {
    const known = today.map((run) => leftOf(run.summary, step)).find((left) => left !== null);
    if (known) return true;
  }
  return false;
}

/**
 * 새 매물 알림을 보냈어야 할 시각. 평소에는 지금이다.
 * 바로 앞까지 이어서 쉬었거나(A-117) 오늘 다 보내지 못한 차례가 있으면 그 첫 차례다. 그래야 나중에 받는 사람도 같은 매물을 본다
 */
export function digestDueAt(runs: readonly CronRunSummary[], now: Date): Date {
  let dueAt = now;
  for (const { startedAt, summary } of runs) {
    const unfinishedToday =
      kstDateKey(startedAt) === kstDateKey(now) && leftOf(summary, 'digest') !== 0;
    if (!isPaused(summary) && !unfinishedToday) break;
    dueAt = startedAt;
  }
  return dueAt;
}

/**
 * 이번 주 권유가 시간이 모자라 남긴 샵이 있으면 이어서 할 곳. 없으면 null.
 * after는 마지막으로 본 샵이고, 한 곳도 보지 못했으면 null이다.
 * 이어서 하던 실행이 실패했거나 끊겼으면 그 앞의 실행을 본다. runs는 최근 실행부터다
 */
export function weeklySuggestResume(
  runs: readonly CronRunSummary[],
  now: Date,
): { after: string | null } | null {
  const known = runs
    .filter((run) => weekStartOf(run.startedAt) === weekStartOf(now))
    .find((run) => leftOf(run.summary, 'suggest') !== null);
  if (!known || leftOf(known.summary, 'suggest') === 0) return null;
  const lastShopId = stepResult(known.summary, 'suggest')?.lastShopId;
  return { after: typeof lastShopId === 'string' ? lastShopId : null };
}

/** since부터 작업 하나가 끝나고도 남을 시간(CRON_RUN_TIMEOUT_MINUTES)이 지났는지 */
function isRunOverdue(since: Date, now: Date): boolean {
  return now.getTime() - since.getTime() >= CRON_RUN_TIMEOUT_MINUTES * 60 * 1000;
}

/**
 * 이번 주 권유가 통째로 실패해서 오늘 처음부터 다시 할지(NOTI-30, 12/29 nnoinn). 실패한 그날만 다시 한다.
 * - 가장 최근 실행이 오늘 실패했거나, 끝난 기록 없이 시간이 다 지났다. 아직 도는 중이면 기다린다
 * - 월요일 작업 시각이 지났는데 이번 주 실행 기록이 아예 없다(서버까지 오지 못했거나 기록도 남기지 못함)
 * 이번 주에 권유를 한 번이라도 돌린 결과가 있으면 실패한 주가 아니다. 남긴 샵은 weeklySuggestResume이 본다. runs는 최근 실행부터다
 */
function isWeeklySuggestFailedToday(runs: readonly CronRunResult[], now: Date): boolean {
  const thisWeek = runs.filter((run) => weekStartOf(run.startedAt) === weekStartOf(now));
  if (thisWeek.some((run) => leftOf(run.summary, 'suggest') !== null)) return false;
  const today = kstDateKey(now);
  if (thisWeek.length === 0) {
    const dueAt = addHours(startOfKstDay(now), WEEKLY_SUGGEST_HOUR);
    return today === weekStartOf(now) && isRunOverdue(dueAt, now);
  }
  const [last] = thisWeek;
  if (kstDateKey(last.startedAt) !== today) return false;
  return last.ok === false || (last.ok === null && isRunOverdue(last.startedAt, now));
}

/**
 * 남긴 샵에 지금 이어서 보내거나, 통째로 실패한 날 처음부터 다시 보낼지. 밤 9시~아침 8시에는 하지 않는다.
 * 남긴 샵은 점검으로 쉰 뒤와 같게 같은 주 안에서 한다
 */
export function shouldContinueWeeklySuggest(runs: readonly CronRunResult[], now: Date): boolean {
  if (isQuietHour(now)) return false;
  return weeklySuggestResume(runs, now) !== null || isWeeklySuggestFailedToday(runs, now);
}

/** 정산 묶기가 그 지급일에 남긴 결과. 다른 지급일이거나, 쉬었거나, 실패했거나, 도는 중이면 null */
function batchResult(summary: unknown, payoutDate: string): Record<string, unknown> | null {
  if (typeof summary !== 'object' || summary === null) return null;
  const result = summary as Record<string, unknown>;
  return result.payoutDate === payoutDate ? result : null;
}

/**
 * 지금 묶을 지급일(오늘이나 어제)에 시간이 모자라 남긴 샵이 있으면 이어서 묶을 곳. 없으면 null.
 * after는 마지막으로 본 샵이고, 한 곳도 보지 못했으면 null이다. 돈이라 밤에도 이어서 한다.
 * 이어서 하던 실행이 실패했거나 끊겼으면 그 앞의 실행을 본다. runs는 최근 실행부터다.
 * 가장 최근 실행이 점검으로 쉰 것이면 null이다. 쉰 새벽 작업은 처음 샵부터 해서 전날 실패한 샵도 다시 본다
 */
export function settlementResume(
  runs: readonly CronRunSummary[],
  now: Date,
): { after: string | null } | null {
  const payoutDate = payoutDateToBatch(now);
  if (!payoutDate || trailingPause(runs)) return null;
  const known = runs.map((run) => batchResult(run.summary, payoutDate)).find((run) => run !== null);
  if (!known || typeof known.left !== 'number' || known.left === 0) return null;
  return { after: typeof known.lastShopId === 'string' ? known.lastShopId : null };
}
