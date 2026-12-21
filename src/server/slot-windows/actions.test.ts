// 시간대 [예약하기](holdWindowSlot)의 서비스 점검 막기(A-117, OPS-22). 로그인·DB·시각은 가짜로 바꿔서 DB 없이 돈다.
// 홀딩 조건과 저장은 hold-store.db.test.ts, 동시에 눌렀을 때는 hold-concurrency.db.test.ts가 실제 DB로 본다.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fail, ok } from '@/lib/result';
import type { MaintenanceWindow } from '@/server/maintenance/rules';

const INPUT = {
  windowId: '2b3c4d5e-6f70-4812-9a3b-4c5d6e7f8091',
  menuId: '9f8e7d6c-5b4a-4321-8fed-cba987654321',
  startAt: '2026-11-01T06:00:00.000Z',
};
const NOW = new Date('2026-11-01T03:00:00.000Z'); // 한국 시간 12시
const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60 * 1000);

const state = vi.hoisted(() => ({
  auth: null as unknown,
  maintenance: null as MaintenanceWindow | null,
  activeHold: null as unknown,
  activeHoldReads: [] as unknown[],
  acquires: [] as unknown[],
}));

vi.mock('@/lib/request-time', () => ({ getRequestNow: async () => NOW }));
vi.mock('@/server/auth', () => ({
  requireCustomer: async () => state.auth,
  requireShopOwner: async () => state.auth,
}));
vi.mock('@/db', () => ({
  getDb: () => ({ transaction: (run: (tx: string) => unknown) => run('tx') }),
}));
vi.mock('@/server/maintenance/store', () => ({
  readOpenMaintenance: async () => state.maintenance,
}));
vi.mock('@/server/payments/hold-store', () => ({
  readMyActiveHold: async (_db: unknown, input: unknown) => {
    state.activeHoldReads.push(input);
    return state.activeHold;
  },
}));
vi.mock('./hold-store', () => ({
  acquireWindowHold: async (tx: unknown, input: unknown) => {
    state.acquires.push({ tx, input });
    return { ok: true, slotId: 'slot-1', holdExpiresAt: at(10) };
  },
}));

const { holdWindowSlot } = await import('./actions');

const HELD = ok({
  slotId: 'slot-1',
  holdExpiresAt: at(10).toISOString(),
  serverNow: NOW.toISOString(),
});

beforeEach(() => {
  state.auth = ok({ userId: 'user-1', customerId: 'customer-1' });
  state.maintenance = null;
  state.activeHold = null;
  state.activeHoldReads = [];
  state.acquires = [];
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('holdWindowSlot과 서비스 점검', () => {
  it('점검이 없으면 트랜잭션 안에서 홀딩하고, 내 홀딩을 따로 읽지 않는다', async () => {
    expect(await holdWindowSlot(INPUT)).toEqual(HELD);
    expect(state.acquires).toEqual([
      {
        tx: 'tx',
        input: {
          windowId: INPUT.windowId,
          menuId: INPUT.menuId,
          startAt: new Date(INPUT.startAt),
          customerId: 'customer-1',
          now: NOW,
        },
      },
    ]);
    expect(state.activeHoldReads).toEqual([]);
  });

  it('예약한 점검 시작 10분 전부터 새로 홀딩하지 않고 언제 다시 하면 되는지 알린다', async () => {
    const window = { mode: 'payments_only', endsAt: at(120) } as const;
    state.maintenance = { ...window, startsAt: at(11) };
    expect(await holdWindowSlot(INPUT)).toEqual(HELD);

    state.maintenance = { ...window, startsAt: at(10) };
    expect(await holdWindowSlot(INPUT)).toEqual(
      fail('MAINTENANCE', '곧 결제 점검을 시작해요. 14:00 뒤에 다시 시도해 주세요.'),
    );
    expect(state.acquires).toHaveLength(1);
  });

  it.each(['payments_only', 'full'])('비상 스위치 %s도 새 홀딩을 막는다', async (mode) => {
    vi.stubEnv('MAINTENANCE_MODE', mode);
    expect(await holdWindowSlot(INPUT)).toMatchObject({
      ok: false,
      error: { code: 'MAINTENANCE' },
    });
    expect(state.acquires).toEqual([]);
  });

  it('이미 홀딩 중이면 새 홀딩이 생기지 않으므로 평소처럼 처리한다', async () => {
    vi.stubEnv('MAINTENANCE_MODE', 'payments_only');
    state.activeHold = { slotId: 'slot-1' };
    expect(await holdWindowSlot(INPUT)).toEqual(HELD);
    expect(state.activeHoldReads).toEqual([{ customerId: 'customer-1', now: NOW }]);
  });

  it('로그인하지 않았으면 점검보다 그 실패를 먼저 알린다', async () => {
    vi.stubEnv('MAINTENANCE_MODE', 'payments_only');
    state.auth = fail('UNAUTHENTICATED', '로그인해 주세요');
    expect(await holdWindowSlot(INPUT)).toEqual(state.auth);
  });
});
