// 조건 알림 주소 (C-604 ②, #750). CRON_SECRET이 맞을 때만 보내는지, 어느 작업 이름·시각으로 실행 기록을 남기는지 본다.
// 보내기 자체는 src/server/notifications/condition-alerts.test.ts가 본다.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-12-07T05:00:00.000Z');
const SUMMARY = { items: 4, customers: 3, sent: 2, morning: 1, failed: 0 };
const state = vi.hoisted(() => ({ send: vi.fn() }));

vi.mock('@/db', () => ({ getDb: () => 'db' }));
// 점검이 없는 평소 상태(A-117). 점검 중은 아래 '서비스 점검' 테스트가 비상 스위치로 켠다
vi.mock('@/server/maintenance/store', () => ({ readOpenMaintenance: async () => null }));
const cronRuns = vi.hoisted(() => ({ jobs: [] as unknown[] }));
// 실행 기록(#373 ⑥)은 run-log.db.test.ts가 실제 DB로 본다. 여기서는 어느 작업 이름·시각으로 감싸는지만 본다
vi.mock('@/server/cron/run-log', () => ({
  recordCronRun: async (db: unknown, job: string, now: Date, run: () => Promise<unknown>) => {
    cronRuns.jobs.push({ db, job, now });
    return run();
  },
}));
vi.mock('@/lib/request-time', () => ({ getRequestNow: async () => NOW }));
vi.mock('@/server/notifications', () => ({ sendConditionAlerts: state.send }));

const { POST } = await import('./route');

function request(authorization?: string) {
  return new Request('http://localhost/api/cron/condition-alerts', {
    method: 'POST',
    headers: authorization ? { authorization } : {},
  });
}

beforeEach(() => {
  cronRuns.jobs = [];
  state.send.mockReset();
  state.send.mockResolvedValue(SUMMARY);
  vi.stubEnv('CRON_SECRET', 'cron-secret-test');
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('POST /api/cron/condition-alerts', () => {
  it('값이 맞으면 서버 시각으로 조건 알림을 보내고, condition-alerts 실행 기록으로 감싸 결과 개수를 돌려준다', async () => {
    const response = await POST(request('Bearer cron-secret-test'));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(SUMMARY);
    expect(state.send).toHaveBeenCalledWith('db', NOW);
    expect(cronRuns.jobs).toEqual([{ db: 'db', job: 'condition-alerts', now: NOW }]);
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

describe('서비스 점검 (A-117, OPS-22)', () => {
  it('전체 점검 중에는 일하지 않고 바로 끝나고, 쉬었다는 기록만 남긴다', async () => {
    vi.stubEnv('MAINTENANCE_MODE', 'full');
    const response = await POST(request('Bearer cron-secret-test'));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ paused: true });
    expect(cronRuns.jobs).toEqual([{ db: 'db', job: 'condition-alerts', now: NOW }]);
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
