// 주간 매물 권유 알림 주소 (S-411, #626). CRON_SECRET이 맞을 때만 보내는지, 어느 작업 이름·시각으로 실행 기록을 남기는지,
// 알림함에 넣은 뒤 푸시를 보내고 시간이 모자라면 멈췄다가 이어서 하는지(NOTI-30, #1023 서-18) 본다.
// 보내기 자체는 src/server/notifications/weekly-suggest.test.ts가 본다.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-11-30T01:00:00.000Z');
const SUMMARY = {
  shops: 3,
  sent: 2,
  nothingToSuggest: 1,
  failed: 0,
  left: 0,
  lastShopId: 's-3',
};
const PUSHES = { sent: 4, failed: 0, quiet: 0, left: 0 };
const state = vi.hoisted(() => ({ send: vi.fn(), drain: vi.fn(), order: [] as string[] }));

vi.mock('@/db', () => ({ getDb: () => 'db' }));
// 점검이 없는 평소 상태(A-117). 점검 중은 아래 '서비스 점검' 테스트가 비상 스위치로 켠다
vi.mock('@/server/maintenance/store', () => ({ readOpenMaintenance: async () => null }));
const cronRuns = vi.hoisted(() => ({ jobs: [] as unknown[] }));
// 실행 기록(#373 ⑥)은 run-log.db.test.ts가 실제 DB로 본다. 여기서는 어느 작업 이름·시각으로 감싸는지만 본다
vi.mock('@/server/cron/run-log', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/server/cron/run-log')>()),
  recordCronRun: async (db: unknown, job: string, now: Date, run: () => Promise<unknown>) => {
    cronRuns.jobs.push({ db, job, now });
    return run();
  },
}));
vi.mock('@/lib/request-time', () => ({ getRequestNow: async () => NOW }));
// 지난 실행 읽기는 run-history.db.test.ts가 실제 DB로 본다
const history = vi.hoisted(() => ({ runs: [] as { startedAt: Date; summary: unknown }[] }));
vi.mock('@/server/cron/run-history', () => ({
  // 자기 작업의, 이번 실행 전 기록을 읽는지도 본다
  readRecentRuns: async (_db: unknown, job: string, before: Date) =>
    job === 'weekly-suggest' && before === NOW ? history.runs : [],
}));
vi.mock('@/server/notifications', () => ({
  sendWeeklySuggestions: state.send,
  drainPushQueue: state.drain,
}));

const { POST } = await import('./route');
const { runWeeklySuggestJob } = await import('@/server/cron/weekly-suggest-job');

function request(authorization?: string) {
  return new Request('http://localhost/api/cron/weekly-suggest', {
    method: 'POST',
    headers: authorization ? { authorization } : {},
  });
}

beforeEach(() => {
  cronRuns.jobs = [];
  history.runs = [];
  state.order = [];
  state.send.mockReset();
  state.send.mockImplementation(async () => {
    state.order.push('send');
    return SUMMARY;
  });
  state.drain.mockReset();
  state.drain.mockImplementation(async () => {
    state.order.push('drain');
    return PUSHES;
  });
  vi.stubEnv('CRON_SECRET', 'cron-secret-test');
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('POST /api/cron/weekly-suggest', () => {
  it('값이 맞으면 서버 시각으로 권유 알림을 알림함에 넣은 뒤 푸시를 보내고, weekly-suggest 실행 기록으로 감싸 결과 개수를 돌려준다', async () => {
    const response = await POST(request('Bearer cron-secret-test'));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ suggest: SUMMARY, pushQueue: PUSHES });
    const hasTime = expect.any(Function);
    expect(state.send.mock.calls).toEqual([['db', NOW, { after: null, hasTime }]]);
    expect(state.drain.mock.calls).toEqual([['db', NOW, { hasTime }]]);
    expect(state.order).toEqual(['send', 'drain']);
    expect(cronRuns.jobs).toEqual([{ db: 'db', job: 'weekly-suggest', now: NOW }]);
  });

  it.each([
    ['헤더 없음', undefined],
    ['값이 다름', 'Bearer cron-secret-tesX'],
    ['Bearer 없이 값만', 'cron-secret-test'],
  ])('%s → 401이고 보내지 않는다', async (_, authorization) => {
    const response = await POST(request(authorization));
    expect(response.status).toBe(401);
    expect(state.send).not.toHaveBeenCalled();
    expect(cronRuns.jobs).toEqual([]);
  });
});

describe('시간이 모자랄 때 (NOTI-30, #1023 서-18)', () => {
  /** 넣기와 푸시 보내기에 넘긴 hasTime이 같은 답을 하는지 보고 그 답을 준다 */
  const canSend = () => {
    const answers = [state.send, state.drain].map((work) => work.mock.lastCall![2].hasTime());
    expect(new Set(answers).size).toBe(1);
    return answers[0];
  };

  it('작업을 시작하고 35초까지만 한다. 50초가 되기 전에 하던 묶음을 끝낼 시간을 남긴다', async () => {
    vi.useFakeTimers();
    try {
      await POST(request('Bearer cron-secret-test'));
      vi.advanceTimersByTime(34_999);
      expect(canSend()).toBe(true);
      vi.advanceTimersByTime(1);
      expect(canSend()).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('리마인드 작업 뒤에 이어서 돌면 앞에서 쓴 시간을 뺀다', async () => {
    vi.useFakeTimers();
    try {
      const started = performance.now();
      vi.advanceTimersByTime(20_000);
      await runWeeklySuggestJob('db' as never, NOW, { started });
      vi.advanceTimersByTime(14_999);
      expect(canSend()).toBe(true);
      vi.advanceTimersByTime(1);
      expect(canSend()).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('이번 주에 남긴 샵이 있으면 마지막으로 본 샵 다음부터, 지난주에 남긴 것이면 처음부터 한다', async () => {
    const summary = { suggest: { ...SUMMARY, left: 13, lastShopId: 's-9' }, pushQueue: PUSHES };
    history.runs = [{ startedAt: new Date('2026-11-30T00:55:00.000Z'), summary }];
    await POST(request('Bearer cron-secret-test'));
    expect(state.send.mock.lastCall![2].after).toBe('s-9');

    history.runs = [{ startedAt: new Date('2026-11-23T01:00:00.000Z'), summary }];
    await POST(request('Bearer cron-secret-test'));
    expect(state.send.mock.lastCall![2].after).toBeNull();
  });

  it('권유가 실패해도 기다리는 푸시는 보내고, 오류는 주소까지 올라온다', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    state.send.mockRejectedValue(new Error('boom'));
    await expect(POST(request('Bearer cron-secret-test'))).rejects.toThrow('boom');
    expect(state.drain).toHaveBeenCalledTimes(1);
  });
});

describe('서비스 점검 (A-117, OPS-22)', () => {
  it('전체 점검 중에는 일하지 않고 바로 끝나고, 쉬었다는 기록만 남긴다', async () => {
    vi.stubEnv('MAINTENANCE_MODE', 'full');
    const response = await POST(request('Bearer cron-secret-test'));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ paused: true });
    expect(cronRuns.jobs).toEqual([{ db: 'db', job: 'weekly-suggest', now: NOW }]);
    expect(state.send).not.toHaveBeenCalled();
  });

  it("'결제만 멈춤'에는 포트원을 부르지 않는 작업이라 그대로 돈다", async () => {
    vi.stubEnv('MAINTENANCE_MODE', 'payments_only');
    expect(await (await POST(request('Bearer cron-secret-test'))).json()).not.toHaveProperty(
      'paused',
    );
    expect(state.send).toHaveBeenCalled();
  });
});
