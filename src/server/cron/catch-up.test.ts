// 전체 점검으로 쉰 작업 따라잡기(A-117, OPS-22): 쉰 작업만, 한 번에 하나, 그 작업의 실행 기록으로 남기는지.
// 주간 권유는 통째로 실패한 날에도 다시 돌리는지(NOTI-30), 성공하면 신호를 보내는지(OPS-45)도 본다.
// 언제 돌릴지는 pause-rules.test.ts, 지난 실행 읽기는 run-history.db.test.ts가 본다.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// 월요일 낮. 세 작업 모두 돌릴 수 있는 때다
const NOW = new Date('2026-12-21T14:00:00+09:00');
const EARLIER = new Date('2026-12-21T13:00:00+09:00');
const PAUSED = [{ startedAt: EARLIER, summary: { paused: true }, ok: true }];
const RAN = [{ startedAt: EARLIER, summary: { sent: 1 }, ok: true }];
const FAILED = [{ startedAt: EARLIER, summary: null, ok: false }];

const state = vi.hoisted(() => ({
  now: null as Date | null,
  runs: {} as Record<string, unknown[]>,
  recorded: [] as unknown[],
  batch: vi.fn(),
  digest: vi.fn(),
  weekly: vi.fn(),
  heartbeat: vi.fn(),
}));

vi.mock('./run-history', () => ({
  readRecentRuns: async (_db: unknown, job: string, before: Date) =>
    before === state.now ? state.runs[job] : [],
}));
vi.mock('./run-log', () => ({
  recordCronRun: async (db: unknown, job: string, now: Date, run: () => Promise<unknown>) => {
    state.recorded.push({ db, job, now });
    return run();
  },
}));
vi.mock('./heartbeat', () => ({ sendCronHeartbeat: state.heartbeat }));
vi.mock('./slot-digest-job', () => ({ runSlotDigestJob: state.digest }));
vi.mock('./settlement-batch-job', () => ({ runSettlementBatchJob: state.batch }));
vi.mock('./weekly-suggest-job', () => ({ runWeeklySuggestJob: state.weekly }));

const { catchUpPausedJob } = await import('./catch-up');
/** 리마인드 작업이 시작한 때 */
const TIME = { started: 1234 };
const db = 'db' as unknown as Parameters<typeof catchUpPausedJob>[0];

beforeEach(() => {
  state.now = NOW;
  state.runs = { 'settlement-batch': RAN, 'slot-digest': RAN, 'weekly-suggest': RAN };
  state.recorded = [];
  for (const run of [state.batch, state.digest, state.weekly, state.heartbeat]) run.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('catchUpPausedJob', () => {
  it('쉰 작업이 없으면 아무것도 하지 않는다', async () => {
    expect(await catchUpPausedJob(db, NOW, TIME)).toBeNull();
    expect(state.recorded).toEqual([]);
    expect(state.heartbeat).not.toHaveBeenCalled();
  });

  it('정산 묶기를 처음 샵부터 돌리고 그 작업의 기록으로 남긴다', async () => {
    state.runs['settlement-batch'] = PAUSED;
    expect(await catchUpPausedJob(db, NOW, TIME)).toBe('settlement-batch');
    expect(state.batch.mock.calls).toEqual([['db', NOW, { ...TIME, after: null }]]);
    expect(state.recorded).toEqual([{ db: 'db', job: 'settlement-batch', now: NOW }]);
  });

  it.each([
    // 알림 두 가지는 리마인드 작업이 쓰고 남은 시간만큼만 한다
    ['slot-digest', 'digest', ['db', NOW, TIME]],
    ['weekly-suggest', 'weekly', ['db', NOW, TIME]],
  ] as const)('%s를 돌리고 그 작업의 기록으로 남긴다', async (job, run, args) => {
    state.runs[job] = PAUSED;
    expect(await catchUpPausedJob(db, NOW, TIME)).toBe(job);
    expect(state[run].mock.calls).toEqual([args]);
    expect(state.recorded).toEqual([{ db: 'db', job, now: NOW }]);
  });

  it('정산 묶기가 그 지급일에 시간이 모자라 남긴 샵이 있으면 마지막으로 본 샵 다음부터 묶는다. 알림보다 먼저다(SETTLE-22)', async () => {
    // 지급일(목요일) 새벽
    const thursday = new Date('2026-12-17T00:35:00+09:00');
    const summary = { status: 'done', payoutDate: '2026-12-17', left: 13, lastShopId: 's-9' };
    state.now = thursday;
    state.runs = {
      'settlement-batch': [{ startedAt: new Date('2026-12-17T00:30:00+09:00'), summary }],
      'slot-digest': PAUSED,
      'weekly-suggest': PAUSED,
    };
    expect(await catchUpPausedJob(db, thursday, TIME)).toBe('settlement-batch');
    expect(state.batch.mock.calls).toEqual([['db', thursday, { ...TIME, after: 's-9' }]]);
    expect(state.recorded).toEqual([{ db: 'db', job: 'settlement-batch', now: thursday }]);
  });

  it('새 매물 알림이 오늘 시간이 모자라 남긴 사람이 있으면 다시 돌려 이어서 한다. 다른 작업은 그렇지 않다(NOTI-28)', async () => {
    const unfinished = [{ startedAt: EARLIER, summary: { digest: { sent: 500, left: 701 } } }];
    state.runs = {
      'settlement-batch': unfinished,
      'slot-digest': RAN,
      'weekly-suggest': unfinished,
    };
    expect(await catchUpPausedJob(db, NOW, TIME)).toBeNull();

    state.runs['slot-digest'] = unfinished;
    expect(await catchUpPausedJob(db, NOW, TIME)).toBe('slot-digest');
    expect(state.digest.mock.calls).toEqual([['db', NOW, TIME]]);
  });

  it('주간 권유가 이번 주에 시간이 모자라 남긴 샵이 있으면 다시 돌려 이어서 한다. 새 매물 알림이 남긴 사람이 먼저다(NOTI-30)', async () => {
    const unfinished = [
      { startedAt: EARLIER, summary: { suggest: { sent: 10, left: 13, lastShopId: 's-9' } } },
    ];
    state.runs = {
      'settlement-batch': unfinished,
      'slot-digest': unfinished,
      'weekly-suggest': unfinished,
    };
    expect(await catchUpPausedJob(db, NOW, TIME)).toBe('weekly-suggest');
    expect(state.weekly.mock.calls).toEqual([['db', NOW, TIME]]);
    expect(state.recorded).toEqual([{ db: 'db', job: 'weekly-suggest', now: NOW }]);

    state.runs['slot-digest'] = [{ startedAt: EARLIER, summary: { digest: { left: 1 } } }];
    expect(await catchUpPausedJob(db, NOW, TIME)).toBe('slot-digest');
  });

  it('주간 권유가 오늘 통째로 실패했으면 처음부터 다시 돌리고, 성공하면 신호를 보낸다. 다른 작업은 다음 차례를 기다린다(NOTI-30)', async () => {
    state.runs = { 'settlement-batch': FAILED, 'slot-digest': FAILED, 'weekly-suggest': RAN };
    expect(await catchUpPausedJob(db, NOW, TIME)).toBeNull();

    state.runs['weekly-suggest'] = FAILED;
    expect(await catchUpPausedJob(db, NOW, TIME)).toBe('weekly-suggest');
    expect(state.weekly.mock.calls).toEqual([['db', NOW, TIME]]);
    expect(state.recorded).toEqual([{ db: 'db', job: 'weekly-suggest', now: NOW }]);
    // 신호는 작업을 한 뒤에 한 번 보낸다
    expect(state.heartbeat.mock.calls).toEqual([['weekly-suggest']]);
    expect(state.weekly.mock.invocationCallOrder[0]).toBeLessThan(
      state.heartbeat.mock.invocationCallOrder[0],
    );
  });

  it('여러 작업이 쉬었으면 한 번에 하나만, 정산부터 한다', async () => {
    state.runs = { 'settlement-batch': PAUSED, 'slot-digest': PAUSED, 'weekly-suggest': PAUSED };
    expect(await catchUpPausedJob(db, NOW, TIME)).toBe('settlement-batch');
    state.runs['settlement-batch'] = RAN;
    expect(await catchUpPausedJob(db, NOW, TIME)).toBe('slot-digest');
    state.runs['slot-digest'] = RAN;
    expect(await catchUpPausedJob(db, NOW, TIME)).toBe('weekly-suggest');
    expect(state.recorded).toHaveLength(3);
  });

  it('아직 돌릴 때가 아닌 작업은 건너뛰고 다음 작업을 본다. 이어서 쉬었으면 마지막으로 쉰 시각으로 정한다', async () => {
    const yesterday = new Date('2026-12-20T13:00:00+09:00');
    state.runs['slot-digest'] = [{ startedAt: yesterday, summary: { paused: true } }];
    state.runs['weekly-suggest'] = PAUSED;
    expect(await catchUpPausedJob(db, NOW, TIME)).toBe('weekly-suggest');

    state.runs['slot-digest'] = [...PAUSED, { startedAt: yesterday, summary: { paused: true } }];
    expect(await catchUpPausedJob(db, NOW, TIME)).toBe('slot-digest');
  });

  it('실패해도 던지지 않는다(리마인드 작업까지 실패로 남지 않게). 오류 이름만 로그에 남긴다', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    state.runs['settlement-batch'] = PAUSED;
    state.batch.mockRejectedValue(new TypeError('postgres://secret'));
    expect(await catchUpPausedJob(db, NOW, TIME)).toBe('settlement-batch');
    expect(logged).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(logged.mock.calls)).toContain('TypeError');
    expect(JSON.stringify(logged.mock.calls)).not.toContain('secret');
    // 실패하면 신호를 보내지 않는다(OPS-45)
    expect(state.heartbeat).not.toHaveBeenCalled();
  });
});
