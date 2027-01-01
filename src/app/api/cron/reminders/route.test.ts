// 예약 리마인드 주소 (W17 ①, 합의 후 취소 정리 #320, 옵션 환불 신청 넘기기 #825, 별점 묻기 #691, 방문 처리 알림·자동 처리 #829, 빠진 예약 알림 #1023 서-13, 파트너 기록 X-210).
// CRON_SECRET이 맞을 때만 하는지, 어떤 순서로 하는지, 하나가 실패해도 나머지를 하는지(#1023 서-8) 본다.
// 보내기·정리·처리 자체는 reminders.test.ts·agreed-cancel-expiry.test.ts·option-refund-escalation.test.ts·auto-visit.test.ts·partner-store.db.test.ts가 본다.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { REMINDER_CRON_SECONDS } from '@/server/policy/cron';
import { PUSH_QUEUE_CRON_SECONDS } from '@/server/policy/notifications';

const NOW = new Date('2026-11-12T04:00:00.000Z');
const SUMMARY = { due: 3, failed: 0, left: 0, pushSent: 2, pushFailed: 1, pushLeft: 0 };
const SWEEP = { expired: 2, closed: 1, failed: 0 };
const OPTION_REFUNDS = { due: 2, escalated: 1, skipped: 1, failed: 0, notifyFailed: 0 };
const RATINGS = { due: 4, failed: 0 };
const MISSED = { due: 1, failed: 0 };
const VISIT_PROMPTS = { due: 2, failed: 0 };
const PARTNERS = { granted: 1, failed: 0 };
const PUSH_QUEUE = { sent: 5, failed: 1, quiet: 0, left: 0 };
const AUTO_VISITS = { due: 3, recorded: 2, skipped: 1, failed: 0 };
const state = vi.hoisted(() => ({
  send: vi.fn(),
  sync: vi.fn(),
  sweep: vi.fn(),
  escalate: vi.fn(),
  rate: vi.fn(),
  missed: vi.fn(),
  prompt: vi.fn(),
  auto: vi.fn(),
  partner: vi.fn(),
  push: vi.fn(),
  order: [] as string[],
}));

vi.mock('@/db', () => ({ getDb: () => 'db' }));
// 점검이 없는 평소 상태(A-117). 점검 중은 아래 '서비스 점검' 테스트가 비상 스위치로 켠다
vi.mock('@/server/maintenance/store', () => ({ readOpenMaintenance: async () => null }));
const cronRuns = vi.hoisted(() => ({ jobs: [] as unknown[], fail: null as Error | null }));
// 실행 기록(#373 ⑥)은 run-log.db.test.ts가 실제 DB로 본다. 여기서는 어느 작업 이름·시각으로 감싸는지만 본다
vi.mock('@/server/cron/run-log', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/server/cron/run-log')>()),
  recordCronRun: async (db: unknown, job: string, now: Date, run: () => Promise<unknown>) => {
    cronRuns.jobs.push({ db, job, now });
    if (cronRuns.fail) throw cronRuns.fail;
    return run();
  },
}));
// 지난 실행 읽기는 run-history.db.test.ts, 쉰 작업 따라잡기는 catch-up.test.ts가 본다
const history = vi.hoisted(() => ({
  runs: [] as { startedAt: Date; summary: unknown }[],
  fail: false,
}));
vi.mock('@/server/cron/run-history', () => ({
  // 자기 작업의, 이번 실행 전 기록을 읽는지도 본다
  readRecentRuns: async (_db: unknown, job: string, before: Date) => {
    if (history.fail) throw new Error('history');
    return job === 'reminders' && before === NOW ? history.runs : [];
  },
}));
const catchUp = vi.hoisted(() => vi.fn());
vi.mock('@/server/cron/catch-up', () => ({ catchUpPausedJob: catchUp }));
vi.mock('@/lib/request-time', () => ({ getRequestNow: async () => NOW }));
vi.mock('@/server/notifications', () => ({
  drainPushQueue: state.push,
  sendDueReminders: state.send,
  sendMissedBookingAlerts: state.missed,
  sendRatingPrompts: state.rate,
}));
vi.mock('@/server/fee-grades', () => ({ grantDuePartners: state.partner }));
vi.mock('@/server/refunds', () => ({
  syncAnswerDeadlines: state.sync,
  sweepAgreedCancelRequests: state.sweep,
  escalateDueOptionRefunds: state.escalate,
}));
vi.mock('@/server/visits', () => ({
  sendVisitPrompts: state.prompt,
  autoRecordVisits: state.auto,
}));

const { POST } = await import('./route');

function request(authorization?: string) {
  return new Request('http://localhost/api/cron/reminders', {
    method: 'POST',
    headers: authorization ? { authorization } : {},
  });
}

beforeEach(() => {
  cronRuns.jobs = [];
  cronRuns.fail = null;
  history.runs = [];
  history.fail = false;
  catchUp.mockReset();
  catchUp.mockResolvedValue(null);
  state.order = [];
  for (const [name, result] of [
    ['sync', 0],
    ['sweep', SWEEP],
    ['escalate', OPTION_REFUNDS],
    ['auto', AUTO_VISITS],
    ['missed', MISSED],
    ['send', SUMMARY],
    ['rate', RATINGS],
    ['prompt', VISIT_PROMPTS],
    ['partner', PARTNERS],
    ['push', PUSH_QUEUE],
  ] as const) {
    state[name].mockReset();
    state[name].mockImplementation(async () => {
      state.order.push(name);
      return result;
    });
  }
  vi.stubEnv('CRON_SECRET', 'cron-secret-test');
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('POST /api/cron/reminders', () => {
  it('값이 맞으면 서버 시각으로 리마인드를 보내고 합의 후 취소 요청을 정리하고 답하지 않은 옵션 환불 신청을 넘기고 빠진 예약 알림을 보내고 별점을 묻고 방문 처리 알림·자동 처리를 한 뒤 결과 개수를 돌려준다', async () => {
    const response = await POST(request('Bearer cron-secret-test'));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      reminders: SUMMARY,
      agreedCancels: SWEEP,
      optionRefunds: OPTION_REFUNDS,
      ratingPrompts: RATINGS,
      visitPrompts: VISIT_PROMPTS,
      autoVisits: AUTO_VISITS,
      missedAlerts: MISSED,
      partners: PARTNERS,
      pushQueue: PUSH_QUEUE,
    });
    expect(state.partner).toHaveBeenCalledWith('db', NOW);
    expect(state.push).toHaveBeenCalledWith('db', NOW, { hasTime: expect.any(Function) });
    expect(state.send).toHaveBeenCalledWith('db', NOW, {
      missedUntil: null,
      hasTime: expect.any(Function),
    });
    expect(state.missed).toHaveBeenCalledWith('db', NOW);
    expect(state.sweep).toHaveBeenCalledWith('db', NOW);
    expect(state.escalate).toHaveBeenCalledWith('db', NOW);
    expect(state.rate).toHaveBeenCalledWith('db', NOW);
    expect(state.prompt).toHaveBeenCalledWith('db', NOW);
    expect(state.auto).toHaveBeenCalledWith('db', NOW);
    expect(state.sync).toHaveBeenCalledWith('db');
  });

  it('예약 상태와 돈이 걸린 일을 먼저 하고 알림은 뒤에 보낸다. 점검으로 막힌 시간만큼 답 기한을 늦추는 일은 맨 앞에서 한 번만 한다', async () => {
    await POST(request('Bearer cron-secret-test'));
    // 기한을 늦춘 뒤에 정리하고(A-117, OPS-33), 기한이 지난 합의 후 취소 요청을 끝낸 뒤 그 예약을 자동 처리한다
    expect(state.order).toEqual([
      'sync',
      'sweep',
      'escalate',
      'auto',
      'missed',
      'send',
      'rate',
      'prompt',
      'partner',
      'push',
    ]);
  });

  it.each([
    ['헤더 없음', undefined],
    ['값이 다름', 'Bearer cron-secret-tesX'],
    ['Bearer 없이 값만', 'cron-secret-test'],
  ])('%s → 401이고 보내지 않는다', async (_, authorization) => {
    const response = await POST(request(authorization));
    expect(response.status).toBe(401);
    expect(state.send).not.toHaveBeenCalled();
    expect(state.sweep).not.toHaveBeenCalled();
    expect(state.escalate).not.toHaveBeenCalled();
    expect(state.prompt).not.toHaveBeenCalled();
    expect(state.auto).not.toHaveBeenCalled();
  });
});

it(`차례를 기다리는 푸시는 작업을 시작하고 ${PUSH_QUEUE_CRON_SECONDS}초가 지나면 더 꺼내지 않는다(#1023 서-18)`, async () => {
  const clock = vi.spyOn(performance, 'now').mockReturnValue(5_000);
  await POST(request('Bearer cron-secret-test'));
  const { hasTime } = state.push.mock.calls[0][2] as { hasTime: () => boolean };
  clock.mockReturnValue(5_000 + PUSH_QUEUE_CRON_SECONDS * 1000 - 1);
  expect(hasTime()).toBe(true);
  clock.mockReturnValue(5_000 + PUSH_QUEUE_CRON_SECONDS * 1000);
  expect(hasTime()).toBe(false);
});

it(`예약 리마인드는 때가 지나면 소용없어서 다른 푸시보다 오래, 작업을 시작하고 ${REMINDER_CRON_SECONDS}초까지 보낸다(#1023 서-18)`, async () => {
  const clock = vi.spyOn(performance, 'now').mockReturnValue(5_000);
  await POST(request('Bearer cron-secret-test'));
  const { hasTime } = state.send.mock.calls[0][2] as { hasTime: () => boolean };
  clock.mockReturnValue(5_000 + REMINDER_CRON_SECONDS * 1000 - 1);
  expect(hasTime()).toBe(true);
  clock.mockReturnValue(5_000 + REMINDER_CRON_SECONDS * 1000);
  expect(hasTime()).toBe(false);
  expect(REMINDER_CRON_SECONDS).toBeGreaterThan(PUSH_QUEUE_CRON_SECONDS);
});

describe('하나가 실패해도 나머지는 한다 (#1023 서-8)', () => {
  const RESULTS = {
    agreedCancels: SWEEP,
    optionRefunds: OPTION_REFUNDS,
    autoVisits: AUTO_VISITS,
    reminders: SUMMARY,
    ratingPrompts: RATINGS,
    visitPrompts: VISIT_PROMPTS,
    missedAlerts: MISSED,
    partners: PARTNERS,
    pushQueue: PUSH_QUEUE,
  };
  const ALL = [
    'sync',
    'sweep',
    'escalate',
    'auto',
    'missed',
    'send',
    'rate',
    'prompt',
    'partner',
    'push',
  ] as const;
  const FAILED = { stepError: 'Error: read failed' };

  it.each([
    ['합의 후 취소 정리', 'sweep', 'agreedCancels'],
    ['옵션 환불 넘기기', 'escalate', 'optionRefunds'],
    ['방문 자동 처리', 'auto', 'autoVisits'],
    ['빠진 예약 알림', 'missed', 'missedAlerts'],
    ['예약 리마인드', 'send', 'reminders'],
    ['별점 묻기', 'rate', 'ratingPrompts'],
    ['방문 처리 알림', 'prompt', 'visitPrompts'],
    ['파트너 기록', 'partner', 'partners'],
    ['여러 사람에게 보내는 푸시', 'push', 'pushQueue'],
  ] as const)('%s만 실패하면 나머지 여덟 가지는 하고 실패로 남긴다', async (_, name, key) => {
    state[name].mockRejectedValueOnce(new Error('read failed'));
    await expect(POST(request('Bearer cron-secret-test'))).rejects.toMatchObject({
      message: `${key} Error: read failed`,
      summary: { ...RESULTS, [key]: FAILED },
    });
    expect(state.order).toEqual(ALL.filter((step) => step !== name));
  });

  it('답 기한을 늦추지 못하면 기한이 지난 것을 정리하는 두 가지만 쉰다(아직 답할 수 있는 요청을 끝내지 않는다)', async () => {
    state.sync.mockRejectedValueOnce(new Error('read failed'));
    await expect(POST(request('Bearer cron-secret-test'))).rejects.toMatchObject({
      summary: { ...RESULTS, agreedCancels: FAILED, optionRefunds: FAILED },
    });
    expect(state.sync).toHaveBeenCalledTimes(1);
    expect(state.order).toEqual(['auto', 'missed', 'send', 'rate', 'prompt', 'partner', 'push']);
  });

  it('지난 실행을 읽지 못하면 예약 리마인드만 쉰다(점검 중에 때가 지난 것을 보내지 않는다)', async () => {
    history.fail = true;
    await expect(POST(request('Bearer cron-secret-test'))).rejects.toMatchObject({
      summary: { ...RESULTS, reminders: { stepError: 'Error: history' } },
    });
    expect(state.send).not.toHaveBeenCalled();
  });

  it('일부가 실패해도 점검으로 쉰 작업은 따라잡는다. 끝나지 않은 일이 있으면 5분 뒤 실행에 맡긴다', async () => {
    state.send.mockRejectedValueOnce(new Error('read failed'));
    await expect(POST(request('Bearer cron-secret-test'))).rejects.toThrow('read failed');
    expect(catchUp).toHaveBeenCalledExactlyOnceWith('db', NOW, { started: expect.any(Number) });

    catchUp.mockClear();
    vi.useFakeTimers();
    try {
      state.send.mockReturnValueOnce(new Promise(() => {}));
      const response = expect(POST(request('Bearer cron-secret-test'))).rejects.toMatchObject({
        timedOut: true,
      });
      await vi.runAllTimersAsync();
      await response;
    } finally {
      vi.useRealTimers();
    }
    expect(catchUp).not.toHaveBeenCalled();
  });
});

describe('실행 기록 (#373 ⑥)', () => {
  it('작업을 "reminders" 이름과 서버 시각으로 감싸고, 401이면 감싸지 않는다', async () => {
    expect((await POST(request('Bearer cron-secret-test'))).status).toBe(200);
    expect(cronRuns.jobs).toEqual([{ db: 'db', job: 'reminders', now: NOW }]);

    cronRuns.jobs = [];
    expect((await POST(request('Bearer wrong'))).status).toBe(401);
    expect(cronRuns.jobs).toEqual([]);
  });

  it('작업이 실패하면 그 오류가 주소까지 올라온다(예약 작업 쪽에서도 실패로 보인다)', async () => {
    cronRuns.fail = new Error('boom');
    await expect(POST(request('Bearer cron-secret-test'))).rejects.toThrow('boom');
    // 점검 중인지도 모르는 실패라 쉰 작업을 돌리지 않는다
    expect(catchUp).not.toHaveBeenCalled();
  });
});

describe('서비스 점검 (A-117, OPS-22)', () => {
  it('전체 점검 중에는 일하지 않고 바로 끝나고, 쉬었다는 기록만 남긴다. 쉰 작업 따라잡기도 하지 않는다', async () => {
    vi.stubEnv('MAINTENANCE_MODE', 'full');
    const response = await POST(request('Bearer cron-secret-test'));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ paused: true });
    expect(cronRuns.jobs).toEqual([{ db: 'db', job: 'reminders', now: NOW }]);
    for (const work of [state.send, state.sweep, state.escalate, state.rate, state.prompt]) {
      expect(work).not.toHaveBeenCalled();
    }
    expect(state.auto).not.toHaveBeenCalled();
    expect(state.missed).not.toHaveBeenCalled();
    expect(state.partner).not.toHaveBeenCalled();
    expect(catchUp).not.toHaveBeenCalled();
  });

  it("'결제만 멈춤'에는 포트원을 부르지 않는 작업이라 그대로 돈다", async () => {
    vi.stubEnv('MAINTENANCE_MODE', 'payments_only');
    await POST(request('Bearer cron-secret-test'));
    expect(state.send).toHaveBeenCalled();
    expect(state.auto).toHaveBeenCalled();
  });

  it('마지막으로 쉰 시각을 넘겨 그때까지 때가 지난 리마인드를 보내지 않게 한다. 그 뒤 평소처럼 돈 실행이 있어도 그렇다', async () => {
    await POST(request('Bearer cron-secret-test'));
    expect(state.send.mock.lastCall?.[2]).toMatchObject({ missedUntil: null });

    const pausedAt = new Date('2026-11-12T03:50:00.000Z');
    history.runs = [
      { startedAt: new Date('2026-11-12T03:55:00.000Z'), summary: { reminders: SUMMARY } },
      { startedAt: pausedAt, summary: { paused: true } },
      { startedAt: new Date('2026-11-12T03:45:00.000Z'), summary: { paused: true } },
    ];
    await POST(request('Bearer cron-secret-test'));
    expect(state.send.mock.lastCall?.[2]).toMatchObject({ missedUntil: pausedAt });
  });

  it('점검으로 쉰 작업 따라잡기는 리마인드 작업의 일을 모두 마친 뒤에 한다', async () => {
    const before = performance.now();
    state.send.mockImplementationOnce(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
      return SUMMARY;
    });
    await POST(request('Bearer cron-secret-test'));
    expect(catchUp).toHaveBeenCalledWith('db', NOW, { started: expect.any(Number) });
    // 따라잡기는 리마인드 작업이 시작한 때를 받아서 남은 시간만 쓴다
    const { started } = catchUp.mock.lastCall![2];
    expect(started).toBeGreaterThanOrEqual(before);
    expect(performance.now() - started).toBeGreaterThanOrEqual(29);
    expect(state.prompt).toHaveBeenCalledBefore(catchUp);
  });
});
