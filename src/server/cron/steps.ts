// 여러 일을 묶은 예약 작업(결제 정리·리마인드·새 매물 알림)이 일을 하나씩 돌리는 길(#1023 서-8·서-9·서-22). 서버에서만 부른다.
// - 하나가 실패해도 나머지는 한다. 모두 한 뒤에 하나라도 실패했으면 CronStepsError를 던져서 실행 기록에 실패로 남긴다
// - 하나가 오래 걸리면 끝나기를 기다리지 않고 다음 일을 시작한다. 그 일은 멈추지 않고 옆에서 이어서 한다.
//   그래서 앞의 일이 작업 시간(60초)을 다 써도 뒤의 일이 시작하지 못하는 일은 없다

import 'server-only';

import { CRON_STEP_WAIT_SECONDS, CRON_STEPS_END_SECONDS } from '@/server/policy/cron';

import { CronStepsError, type FailedStep, isFailedStep } from './failed-step';
import { describeCronError } from './run-log';

/** work가 끝나거나 ms가 지날 때까지 기다린다. work는 실패하지 않는 것만 넘긴다 */
async function waitFor(work: Promise<unknown>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeUp = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, ms);
  });
  await Promise.race([work, timeUp]);
  clearTimeout(timer);
}

async function runStep(name: string, run: () => Promise<unknown>): Promise<unknown> {
  try {
    return await run();
  } catch (error) {
    console.error('[cron] 일 하나 실패:', name, error instanceof Error ? error.name : 'unknown');
    return { stepError: describeCronError(error) } satisfies FailedStep;
  }
}

/** 적은 순서대로 일을 시작하고 처리 개수를 일마다 모아 돌려준다. 먼저 해야 할 일을 위에 적는다 */
export async function runSteps<T extends Record<string, unknown>>(steps: {
  [K in keyof T]: () => Promise<T[K]>;
}): Promise<T> {
  const started = performance.now();
  const results = new Map<string, unknown>();
  const running: Promise<void>[] = [];
  const entries = Object.entries<() => Promise<unknown>>(steps);
  for (const [name, run] of entries) {
    const work = runStep(name, run).then((result) => {
      results.set(name, result);
    });
    running.push(work);
    await waitFor(work, CRON_STEP_WAIT_SECONDS * 1000);
  }
  const spent = performance.now() - started;
  await waitFor(Promise.all(running), CRON_STEPS_END_SECONDS * 1000 - spent);

  const timedOut = results.size < entries.length;
  const unfinished: FailedStep = { stepError: `${CRON_STEPS_END_SECONDS}초 안에 끝나지 않음` };
  const summary = Object.fromEntries(
    entries.map(([name]) => [name, results.has(name) ? results.get(name) : unfinished]),
  );
  if (Object.values(summary).some(isFailedStep)) throw new CronStepsError(summary, timedOut);
  return summary as T;
}
