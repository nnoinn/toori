// 여러 일을 묶은 예약 작업이 일을 하나씩 돌리는 길(#1023 서-8·서-9). 하나가 실패하거나 끝나지 않아도 나머지를 하는지 본다.
// 어떤 일을 어떤 순서로 묶었는지는 각 작업 주소의 route.test.ts가 본다.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CRON_STEP_WAIT_SECONDS, CRON_STEPS_END_SECONDS } from '@/server/policy/cron';

import { CronStepsError } from './failed-step';
import { runSteps } from './steps';

let errors: unknown[][];
let order: string[];

beforeEach(() => {
  vi.useFakeTimers();
  order = [];
  errors = [];
  vi.spyOn(console, 'error').mockImplementation((...args) => void errors.push(args));
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** seconds초 걸리는 일. 시작과 끝을 order에 남긴다 */
const step =
  <T>(name: string, result: T, seconds = 0) =>
  async (): Promise<T> => {
    order.push(`${name} 시작`);
    if (seconds > 0) await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
    order.push(`${name} 끝`);
    return result;
  };

const never = () => new Promise<never>(() => {});

/** 끝까지 돌린 결과나 던진 오류, 걸린 시간(초), 끝났을 때 남아 있는 타이머 수 */
async function settle(work: Promise<unknown>) {
  const started = performance.now();
  let seconds = 0;
  let timers = 0;
  const done = work.then(
    (value) => ({ value, error: null }),
    (error: unknown) => ({ value: null, error }),
  );
  void done.then(() => {
    seconds = (performance.now() - started) / 1000;
    timers = vi.getTimerCount();
  });
  await vi.runAllTimersAsync();
  return { ...(await done), seconds, timers };
}

describe('runSteps', () => {
  it('적은 순서대로 하나가 끝난 뒤 다음 일을 하고, 처리 개수를 일마다 모아 준다', async () => {
    const { value, seconds, timers } = await settle(
      runSteps({ a: step('a', { due: 1 }, 2), b: step('b', { due: 2 }, 3) }),
    );
    expect(value).toEqual({ a: { due: 1 }, b: { due: 2 } });
    expect(order).toEqual(['a 시작', 'a 끝', 'b 시작', 'b 끝']);
    // 일찍 끝나면 정해 둔 시간까지 기다리지 않는다
    expect(seconds).toBe(5);
    expect(timers).toBe(0);
  });

  it('하나가 실패해도 나머지는 하고, 모두 한 뒤 실패로 던진다. 처리 개수에는 한 일과 하지 못한 일이 함께 있다', async () => {
    const { error } = await settle(
      runSteps({
        a: async () => {
          throw new TypeError('fetch failed\n at secret');
        },
        b: step('b', { due: 2 }),
        // 약속을 돌려주기 전에 던져도 같다
        c: () => {
          throw new Error('boom');
        },
        d: step('d', 3),
      }),
    );
    expect(order).toEqual(['b 시작', 'b 끝', 'd 시작', 'd 끝']);
    expect(error).toBeInstanceOf(CronStepsError);
    expect(error).toMatchObject({
      name: 'CronStepsError',
      message: 'a TypeError: fetch failed, c Error: boom',
      summary: {
        a: { stepError: 'TypeError: fetch failed' },
        b: { due: 2 },
        c: { stepError: 'Error: boom' },
        d: 3,
      },
      timedOut: false,
    });
    // 로그에는 어느 일인지와 오류 이름만 남긴다
    expect(errors).toEqual([
      ['[cron] 일 하나 실패:', 'a', 'TypeError'],
      ['[cron] 일 하나 실패:', 'c', 'Error'],
    ]);
  });

  it('하나가 오래 걸리면 다음 일을 먼저 시작하고, 끝에서 기다렸다가 그 처리 개수도 남긴다', async () => {
    const slow = CRON_STEP_WAIT_SECONDS + 4;
    const { value, seconds } = await settle(
      runSteps({ a: step('a', { due: 1 }, slow), b: step('b', { due: 2 }, 1) }),
    );
    expect(order).toEqual(['a 시작', 'b 시작', 'b 끝', 'a 끝']);
    expect(value).toEqual({ a: { due: 1 }, b: { due: 2 } });
    expect(seconds).toBe(slow);
  });

  it('끝나지 않는 일이 있어도 나머지를 하고, 정한 시간에 끝나지 않은 일만 실패로 남긴다', async () => {
    const { error, seconds } = await settle(
      runSteps({ a: never, b: step('b', { due: 2 }), c: never }),
    );
    expect(seconds).toBe(CRON_STEPS_END_SECONDS);
    expect(error).toMatchObject({
      summary: {
        a: { stepError: '50초 안에 끝나지 않음' },
        b: { due: 2 },
        c: { stepError: '50초 안에 끝나지 않음' },
      },
      timedOut: true,
    });
  });

  it('모든 일이 끝나지 않아도 여덟 가지를 모두 시작하고(마지막 일도 42초에), 작업 시간(60초) 안에 끝낸다', async () => {
    const begin = Date.now();
    const started: string[] = [];
    let lastStart = 0;
    const stuck = (name: string) => () => {
      started.push(name);
      lastStart = (Date.now() - begin) / 1000;
      return never();
    };
    const names = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
    const { seconds } = await settle(
      runSteps(Object.fromEntries(names.map((name) => [name, stuck(name)]))),
    );
    expect(started).toEqual(names);
    expect(lastStart).toBe(42);
    expect(seconds).toBeLessThanOrEqual(55);
  });
});
