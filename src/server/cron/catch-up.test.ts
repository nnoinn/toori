// 전체 점검으로 쉰 작업 따라잡기(A-117, OPS-22): 쉰 작업만, 한 번에 하나, 그 작업의 실행 기록으로 남기는지.
// 언제 돌릴지는 pause-rules.test.ts, 지난 실행 읽기는 run-history.db.test.ts가 본다.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PAYMENT_FEE_RATE } from '@/server/policy';

// 월요일 낮. 세 작업 모두 돌릴 수 있는 때다
const NOW = new Date('2026-12-21T14:00:00+09:00');
const EARLIER = new Date('2026-12-21T13:00:00+09:00');
const PAUSED = [{ startedAt: EARLIER, summary: { paused: true } }];
const RAN = [{ startedAt: EARLIER, summary: { sent: 1 } }];

const state = vi.hoisted(() => ({
  runs: {} as Record<string, unknown[]>,
  recorded: [] as unknown[],
  batch: vi.fn(),
  digest: vi.fn(),
  weekly: vi.fn(),
}));

vi.mock('./run-history', () => ({
  readRecentRuns: async (_db: unknown, job: string, before: Date) =>
    before === NOW ? state.runs[job] : [],
}));
vi.mock('./run-log', () => ({
  recordCronRun: async (db: unknown, job: string, now: Date, run: () => Promise<unknown>) => {
    state.recorded.push({ db, job, now });
    return run();
  },
}));
vi.mock('./slot-digest-job', () => ({ runSlotDigestJob: state.digest }));
vi.mock('@/server/settlements/batch', () => ({ runSettlementBatch: state.batch }));
vi.mock('@/server/notifications', () => ({ sendWeeklySuggestions: state.weekly }));

const { catchUpPausedJob } = await import('./catch-up');
const db = 'db' as unknown as Parameters<typeof catchUpPausedJob>[0];

beforeEach(() => {
  state.runs = { 'settlement-batch': RAN, 'slot-digest': RAN, 'weekly-suggest': RAN };
  state.recorded = [];
  for (const run of [state.batch, state.digest, state.weekly]) run.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('catchUpPausedJob', () => {
  it('쉰 작업이 없으면 아무것도 하지 않는다', async () => {
    expect(await catchUpPausedJob(db, NOW)).toBeNull();
    expect(state.recorded).toEqual([]);
  });

  it('정산 묶기를 지금 결제 수수료율로 돌리고 그 작업의 기록으로 남긴다', async () => {
    state.runs['settlement-batch'] = PAUSED;
    expect(await catchUpPausedJob(db, NOW)).toBe('settlement-batch');
    expect(state.batch.mock.calls).toEqual([
      ['db', { now: NOW, paymentFeeRate: PAYMENT_FEE_RATE }],
    ]);
    expect(state.recorded).toEqual([{ db: 'db', job: 'settlement-batch', now: NOW }]);
  });

  it.each([
    ['slot-digest', 'digest'],
    ['weekly-suggest', 'weekly'],
  ] as const)('%s를 돌리고 그 작업의 기록으로 남긴다', async (job, run) => {
    state.runs[job] = PAUSED;
    expect(await catchUpPausedJob(db, NOW)).toBe(job);
    expect(state[run].mock.calls).toEqual([['db', NOW]]);
    expect(state.recorded).toEqual([{ db: 'db', job, now: NOW }]);
  });

  it('여러 작업이 쉬었으면 한 번에 하나만, 정산부터 한다', async () => {
    state.runs = { 'settlement-batch': PAUSED, 'slot-digest': PAUSED, 'weekly-suggest': PAUSED };
    expect(await catchUpPausedJob(db, NOW)).toBe('settlement-batch');
    state.runs['settlement-batch'] = RAN;
    expect(await catchUpPausedJob(db, NOW)).toBe('slot-digest');
    state.runs['slot-digest'] = RAN;
    expect(await catchUpPausedJob(db, NOW)).toBe('weekly-suggest');
    expect(state.recorded).toHaveLength(3);
  });

  it('아직 돌릴 때가 아닌 작업은 건너뛰고 다음 작업을 본다. 이어서 쉬었으면 마지막으로 쉰 시각으로 정한다', async () => {
    const yesterday = new Date('2026-12-20T13:00:00+09:00');
    state.runs['slot-digest'] = [{ startedAt: yesterday, summary: { paused: true } }];
    state.runs['weekly-suggest'] = PAUSED;
    expect(await catchUpPausedJob(db, NOW)).toBe('weekly-suggest');

    state.runs['slot-digest'] = [...PAUSED, { startedAt: yesterday, summary: { paused: true } }];
    expect(await catchUpPausedJob(db, NOW)).toBe('slot-digest');
  });

  it('실패해도 던지지 않는다(리마인드 작업까지 실패로 남지 않게). 오류 이름만 로그에 남긴다', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    state.runs['settlement-batch'] = PAUSED;
    state.batch.mockRejectedValue(new TypeError('postgres://secret'));
    expect(await catchUpPausedJob(db, NOW)).toBe('settlement-batch');
    expect(logged).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(logged.mock.calls)).toContain('TypeError');
    expect(JSON.stringify(logged.mock.calls)).not.toContain('secret');
  });
});
