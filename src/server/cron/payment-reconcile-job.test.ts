// 포트원 결제 맞춰 보기를 하루 한 번만 하는지 본다(#1088, HOLD-25). 실행 기록 읽기는 run-history.db.test.ts가 실제 DB로 본다.

import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { getDb } from '@/db';
import { PAYMENT_RECONCILE_SECONDS } from '@/server/policy/cron';

const state = vi.hoisted(() => ({
  finished: false,
  asked: [] as unknown[],
  reconcile: vi.fn(),
}));

vi.mock('@/server/payments', () => ({ reconcilePayments: state.reconcile }));
vi.mock('./run-history', () => ({
  hasFinishedStep: async (_db: unknown, input: unknown) => {
    state.asked.push(input);
    return state.finished;
  },
}));

const { reconcileOncePerDay } = await import('./payment-reconcile-job');

const db = 'db' as unknown as ReturnType<typeof getDb>;
const kst = (dateTime: string) => new Date(`${dateTime}+09:00`);

beforeEach(() => {
  state.finished = false;
  state.asked = [];
  state.reconcile.mockReset();
  state.reconcile.mockResolvedValue({ checked: 1 });
});

describe('reconcileOncePerDay', () => {
  it('새벽 4시 전에는 기록도 보지 않고 하지 않는다', async () => {
    expect(await reconcileOncePerDay(db, kst('2027-01-05T03:50:00'))).toBeUndefined();
    expect(state.asked).toEqual([]);
    expect(state.reconcile).not.toHaveBeenCalled();
  });

  it('4시가 지났고 오늘 끝낸 기록이 없으면 한다', async () => {
    const now = kst('2027-01-05T04:10:00');
    expect(await reconcileOncePerDay(db, now)).toEqual({ checked: 1 });
    expect(state.asked).toEqual([
      { job: 'payments-sweep', step: 'reconcile', since: kst('2027-01-05T04:00:00') },
    ]);
    expect(state.reconcile).toHaveBeenCalledWith(db, now, expect.any(Function));
  });

  it('오늘 이미 끝냈으면 하지 않는다', async () => {
    state.finished = true;
    expect(await reconcileOncePerDay(db, kst('2027-01-05T04:20:00'))).toBeUndefined();
    expect(state.reconcile).not.toHaveBeenCalled();
  });

  it('정한 시간까지만 쓰게 한다', async () => {
    const clock = vi.spyOn(performance, 'now').mockReturnValue(1_000);
    try {
      await reconcileOncePerDay(db, kst('2027-01-05T04:10:00'));
      const hasTime = state.reconcile.mock.calls[0][2] as () => boolean;
      clock.mockReturnValue(1_000 + PAYMENT_RECONCILE_SECONDS * 1000 - 1);
      expect(hasTime()).toBe(true);
      clock.mockReturnValue(1_000 + PAYMENT_RECONCILE_SECONDS * 1000);
      expect(hasTime()).toBe(false);
    } finally {
      clock.mockRestore();
    }
  });
});
