// 오래된 주문 정리 주소 (W12 ②, #308 ③). CRON_SECRET이 맞을 때만 정리 작업을 부르는지, 하나가 실패하거나 오래 걸려도
// 나머지를 하는지(#1023 서-22) 본다. 정리 자체는 sweep-orders.test.ts·sweep-cancels.test.ts, 시간대 칸 닫기는
// slot-windows/hold-store.db.test.ts가 본다.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CRON_STEPS_END_SECONDS } from '@/server/policy/cron';

const NOW = new Date('2026-11-01T03:00:00.000Z');
const SUMMARY = { checked: 1, confirmed: 1, autoCancelled: 0, failed: 0, abandoned: 0, left: 0 };
const CANCEL_SUMMARY = { checked: 2, finished: 1, cleared: 1, left: 0 };
const state = vi.hoisted(() => ({
  sweep: vi.fn(),
  sweepCancels: vi.fn(),
  closeWindowHolds: vi.fn(),
  reconcile: vi.fn(),
  keptAlerts: [] as unknown[],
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
vi.mock('@/lib/request-time', () => ({ getRequestNow: async () => NOW }));
vi.mock('@/server/payments', () => ({ sweepStaleOrders: state.sweep }));
vi.mock('@/server/refunds', () => ({ sweepStaleCancels: state.sweepCancels }));
vi.mock('@/server/cron/payment-reconcile-job', () => ({ reconcileOncePerDay: state.reconcile }));
vi.mock('@/server/slot-windows', () => ({ closeStaleWindowHolds: state.closeWindowHolds }));
vi.mock('@/server/notifications/alerts', () => ({
  notifyKeptWindowSlotsReleased: (_db: unknown, slotIds: string[]) => {
    state.keptAlerts.push(slotIds);
  },
}));

const { POST } = await import('./route');

function request(authorization?: string) {
  return new Request('http://localhost/api/cron/payments-sweep', {
    method: 'POST',
    headers: authorization ? { authorization } : {},
  });
}

beforeEach(() => {
  cronRuns.jobs = [];
  cronRuns.fail = null;
  state.order = [];
  state.keptAlerts = [];
  state.sweepCancels.mockReset();
  state.sweepCancels.mockImplementation(async () => {
    state.order.push('cancels');
    return CANCEL_SUMMARY;
  });
  state.sweep.mockReset();
  state.sweep.mockImplementation(async () => {
    state.order.push('orders');
    return SUMMARY;
  });
  state.closeWindowHolds.mockReset();
  state.closeWindowHolds.mockImplementation(async () => {
    state.order.push('windowHolds');
    return [{ slotId: 'slot-1', windowId: 'window-1' }];
  });
  // 오늘 차례가 아니면 결과가 없다(평소)
  state.reconcile.mockReset();
  state.reconcile.mockResolvedValue(undefined);
  vi.stubEnv('CRON_SECRET', 'cron-secret-test');
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('POST /api/cron/payments-sweep', () => {
  it('값이 맞으면 서버 시각으로 고객 취소, 주문 순서로 정리하고, 그다음에 결제 없이 끝난 시간대 칸을 닫는다', async () => {
    const response = await POST(request('Bearer cron-secret-test'));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      orders: SUMMARY,
      cancels: CANCEL_SUMMARY,
      windowHolds: 1,
    });
    expect(state.sweep).toHaveBeenCalledWith('db', NOW);
    expect(state.sweepCancels).toHaveBeenCalledWith('db', NOW);
    expect(state.closeWindowHolds).toHaveBeenCalledWith('db', { now: NOW });
    expect(state.order).toEqual(['cancels', 'orders', 'windowHolds']);
    // 닫은 칸 중 마감 때 남긴 칸이 있으면 원장님에게 알린다(고르는 것은 알림 쪽)
    expect(state.keptAlerts).toEqual([['slot-1']]);
  });

  it.each([
    ['헤더 없음', undefined],
    ['값이 다름', 'Bearer cron-secret-tesX'],
    ['길이가 다름', 'Bearer short'],
    ['Bearer 없이 값만', 'cron-secret-test'],
  ])('%s → 401이고 정리하지 않는다', async (_, authorization) => {
    const response = await POST(request(authorization));
    expect(response.status).toBe(401);
    expect(state.sweep).not.toHaveBeenCalled();
    expect(state.sweepCancels).not.toHaveBeenCalled();
    expect(state.closeWindowHolds).not.toHaveBeenCalled();
  });

  it('서버에 CRON_SECRET이 없으면 모두 거절한다', async () => {
    vi.stubEnv('CRON_SECRET', '');
    expect((await POST(request('Bearer '))).status).toBe(401);
    expect(state.sweep).not.toHaveBeenCalled();
  });
});

describe('포트원 결제 목록과 맞춰 보기 (#1088, HOLD-25)', () => {
  const RECONCILED = { checked: 3, confirmed: 1 };

  it('다른 정리를 모두 한 뒤에 하고, 한 날에만 결과를 남긴다', async () => {
    state.reconcile.mockImplementationOnce(async () => {
      state.order.push('reconcile');
      return RECONCILED;
    });
    const response = await POST(request('Bearer cron-secret-test'));
    expect(await response.json()).toEqual({
      orders: SUMMARY,
      cancels: CANCEL_SUMMARY,
      windowHolds: 1,
      reconcile: RECONCILED,
    });
    expect(state.reconcile).toHaveBeenCalledWith('db', NOW);
    expect(state.order).toEqual(['cancels', 'orders', 'windowHolds', 'reconcile']);

    const next = await POST(request('Bearer cron-secret-test'));
    expect(await next.json()).not.toHaveProperty('reconcile');
  });

  it('실패해도 다른 정리의 결과는 남고, 실행은 실패로 남는다', async () => {
    state.reconcile.mockRejectedValueOnce(new Error('list failed'));
    await expect(POST(request('Bearer cron-secret-test'))).rejects.toMatchObject({
      summary: {
        orders: SUMMARY,
        cancels: CANCEL_SUMMARY,
        windowHolds: 1,
        reconcile: { stepError: 'Error: list failed' },
      },
    });
  });

  it.each(['payments_only', 'full'])('서비스 점검(%s) 중에는 하지 않는다', async (mode) => {
    vi.stubEnv('MAINTENANCE_MODE', mode);
    await POST(request('Bearer cron-secret-test'));
    expect(state.reconcile).not.toHaveBeenCalled();
  });
});

describe('하나가 실패하거나 오래 걸려도 나머지는 한다 (#1023 서-22)', () => {
  const RESULTS = { cancels: CANCEL_SUMMARY, orders: SUMMARY, windowHolds: 1 };
  const ALL = ['cancels', 'orders', 'windowHolds'] as const;

  it.each([
    ['취소 정리', 'sweepCancels', 'cancels'],
    ['주문 정리', 'sweep', 'orders'],
    ['시간대 칸 닫기', 'closeWindowHolds', 'windowHolds'],
  ] as const)('%s만 실패하면 나머지 두 가지는 하고 실패로 남긴다', async (_, name, key) => {
    state[name].mockRejectedValueOnce(new Error('read failed'));
    await expect(POST(request('Bearer cron-secret-test'))).rejects.toMatchObject({
      message: `${key} Error: read failed`,
      summary: { ...RESULTS, [key]: { stepError: 'Error: read failed' } },
    });
    expect(state.order).toEqual(ALL.filter((step) => step !== key));
    // 닫지 못했으면 알릴 칸도 없다
    expect(state.keptAlerts).toEqual(key === 'windowHolds' ? [] : [['slot-1']]);
  });

  it('취소 정리가 끝나지 않아도 주문 정리와 시간대 칸 닫기를 하고, 끝나지 않은 일을 실패로 남긴다', async () => {
    vi.useFakeTimers();
    try {
      state.sweepCancels.mockReturnValueOnce(new Promise(() => {}));
      const response = expect(POST(request('Bearer cron-secret-test'))).rejects.toMatchObject({
        timedOut: true,
        summary: {
          ...RESULTS,
          cancels: { stepError: `${CRON_STEPS_END_SECONDS}초 안에 끝나지 않음` },
        },
      });
      await vi.runAllTimersAsync();
      await response;
    } finally {
      vi.useRealTimers();
    }
    expect(state.order).toEqual(['orders', 'windowHolds']);
  });
});

describe('실행 기록 (#373 ⑥)', () => {
  it('작업을 "payments-sweep" 이름과 서버 시각으로 감싸고, 401이면 감싸지 않는다', async () => {
    expect((await POST(request('Bearer cron-secret-test'))).status).toBe(200);
    expect(cronRuns.jobs).toEqual([{ db: 'db', job: 'payments-sweep', now: NOW }]);

    cronRuns.jobs = [];
    expect((await POST(request('Bearer wrong'))).status).toBe(401);
    expect(cronRuns.jobs).toEqual([]);
  });

  it('작업이 실패하면 그 오류가 주소까지 올라온다(예약 작업 쪽에서도 실패로 보인다)', async () => {
    cronRuns.fail = new Error('boom');
    await expect(POST(request('Bearer cron-secret-test'))).rejects.toThrow('boom');
  });
});

describe('서비스 점검 (A-117, OPS-22)', () => {
  it("'결제만 멈춤'이면 포트원을 부르는 주문·취소 정리를 쉬고, 시간대 칸 닫기는 계속한다", async () => {
    vi.stubEnv('MAINTENANCE_MODE', 'payments_only');
    const response = await POST(request('Bearer cron-secret-test'));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ paused: true, windowHolds: 1 });
    expect(state.sweep).not.toHaveBeenCalled();
    expect(state.sweepCancels).not.toHaveBeenCalled();
    expect(state.closeWindowHolds).toHaveBeenCalledWith('db', { now: NOW });
    expect(state.keptAlerts).toEqual([['slot-1']]);
  });

  it("'결제만 멈춤' 중에 시간대 칸을 닫지 못하면, 주문·취소 정리를 쉰 것과 닫지 못한 것을 같이 남긴다", async () => {
    vi.stubEnv('MAINTENANCE_MODE', 'payments_only');
    state.closeWindowHolds.mockRejectedValueOnce(new Error('read failed'));
    await expect(POST(request('Bearer cron-secret-test'))).rejects.toMatchObject({
      summary: { paused: true, windowHolds: { stepError: 'Error: read failed' } },
    });
    expect(state.sweep).not.toHaveBeenCalled();
    expect(state.sweepCancels).not.toHaveBeenCalled();
  });

  it('전체 점검이면 시간대 칸 닫기까지 모두 쉬고, 쉬었다는 기록만 남긴다', async () => {
    vi.stubEnv('MAINTENANCE_MODE', 'full');
    const response = await POST(request('Bearer cron-secret-test'));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ paused: true });
    expect(cronRuns.jobs).toEqual([{ db: 'db', job: 'payments-sweep', now: NOW }]);
    expect(state.sweep).not.toHaveBeenCalled();
    expect(state.sweepCancels).not.toHaveBeenCalled();
    expect(state.closeWindowHolds).not.toHaveBeenCalled();
    expect(state.keptAlerts).toEqual([]);
  });
});
