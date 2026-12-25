// 빠진 예약 확정·취소 알림 보내기(#1023 서-13, NOTI-24). 찾기와 알림 함수는 가짜로 바꾼다.
// 어떤 알림을 빠졌다고 보는지는 missed-booking-alerts.db.test.ts가 실제 DB로 본다.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { getDb } from '@/db';

import type { MissedBookingAlert } from './missed-booking-alert-store';

const state = vi.hoisted(() => ({
  missed: [] as MissedBookingAlert[],
  range: null as unknown,
  sent: [] as unknown[][],
  failFor: null as string | null,
  running: 0,
  mostRunning: 0,
}));

vi.mock('./missed-booking-alert-store', () => ({
  readMissedBookingAlerts: async (_db: unknown, range: unknown) => {
    state.range = range;
    return state.missed;
  },
}));
vi.mock('./alerts', () => {
  const fake =
    (name: string) =>
    async (_db: unknown, ...input: unknown[]) => {
      state.running += 1;
      state.mostRunning = Math.max(state.mostRunning, state.running);
      await Promise.resolve();
      state.running -= 1;
      if (input[0] === state.failFor) throw new TypeError('db down');
      state.sent.push([name, ...input]);
    };
  return {
    sendAgreedCancelResult: fake('합의'),
    sendOwnerFaultCancelled: fake('원장님 사정'),
    sendPaymentAutoCancelled: fake('자동 취소'),
    sendReservationCancelled: fake('취소'),
    sendReservationConfirmed: fake('확정'),
    sendReservationVoided: fake('무효'),
  };
});

const { sendMissedBookingAlerts } = await import('./missed-booking-alerts');

const db = {} as ReturnType<typeof getDb>;
const NOW = new Date('2026-12-25T06:00:00.000Z');

beforeEach(() => {
  state.missed = [];
  state.range = null;
  state.sent = [];
  state.failFor = null;
  state.mostRunning = 0;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('빠진 예약 알림 보내기', () => {
  it('끝난 지 2분이 지난 것부터 24시간 안의 것을 찾는다', async () => {
    expect(await sendMissedBookingAlerts(db, NOW)).toEqual({ due: 0, failed: 0 });
    expect(state.range).toEqual({
      after: new Date('2026-12-24T06:00:00.000Z'),
      until: new Date('2026-12-25T05:58:00.000Z'),
    });
  });

  it('종류마다 원래 보내던 알림 함수로 보낸다', async () => {
    state.missed = [
      { kind: 'confirmed', reservationId: 'r-1' },
      { kind: 'cancelled', reservationId: 'r-2', by: 'customer' },
      { kind: 'cancelled', reservationId: 'r-3', by: 'admin' },
      { kind: 'owner_fault', reservationId: 'r-4', couponReturned: true },
      { kind: 'agreed_cancel', reservationId: 'r-5' },
      { kind: 'voided', reservationId: 'r-6', refundAmount: 14_000, couponReturned: false },
      { kind: 'auto_cancelled', orderId: 'o-1' },
    ];
    expect(await sendMissedBookingAlerts(db, NOW)).toEqual({ due: 7, failed: 0 });
    expect(state.sent).toEqual([
      ['확정', 'r-1'],
      ['취소', 'r-2', { by: 'customer', now: NOW }],
      ['취소', 'r-3', { by: 'admin', now: NOW }],
      ['원장님 사정', 'r-4', expect.objectContaining({ couponReturned: true })],
      // 동의 알림의 키는 취소를 끝낼 때처럼 예약 id다
      ['합의', { reservationId: 'r-5', requestId: 'r-5', result: 'agreed' }],
      ['무효', 'r-6', expect.objectContaining({ refundAmount: 14_000, couponReturned: false })],
      ['자동 취소', 'o-1'],
    ]);
  });

  it('하나가 실패해도 나머지는 보내고 실패한 수를 센다. 동시에 10개씩 모두 보낸다', async () => {
    state.missed = Array.from({ length: 23 }, (_, i) => ({
      kind: 'confirmed',
      reservationId: `r-${i}`,
    }));
    state.failFor = 'r-3';
    expect(await sendMissedBookingAlerts(db, NOW)).toEqual({ due: 23, failed: 1 });
    expect(state.sent).toHaveLength(22);
    expect(state.mostRunning).toBe(10);
    expect(console.error).toHaveBeenCalledWith('[notify] 빠진 예약 알림 실패:', 'TypeError');
  });
});
