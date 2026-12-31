// 우리 기록에 없는 포트원 취소 맞추기 (X-204, W13, #222, #248). 예약 상태와 취소 사유별로 무엇을 하는지 본다. 저장 내용은 refund-store.db.test.ts가 본다.

import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { getDb } from '@/db';
import type { PausedPeriod } from '@/server/maintenance/extend';

import type { RefundTarget } from './refund-store';

const state = vi.hoisted(() => ({
  target: null as unknown,
  periods: [] as PausedPeriod[],
  finishes: [] as unknown[][],
  finished: { refundAmount: 12_250 } as { refundAmount: number } | null,
  adminCancels: [] as unknown[],
  adminFinished: true,
  cancelAlerts: [] as unknown[],
}));

vi.mock('@/server/notifications/alerts', () => ({
  notifyReservationCancelled: (
    _db: unknown,
    reservationId: string,
    options: { by: string; now: Date },
  ) => {
    state.cancelAlerts.push({ reservationId, ...options });
  },
}));

vi.mock('@/server/maintenance/periods', () => ({
  readPausedPeriods: async () => state.periods,
}));
vi.mock('./refund-store', () => ({
  readRefundTargetByOrder: async () => state.target,
  finishAdminCancel: async (_tx: unknown, input: unknown) => {
    state.adminCancels.push(input);
    return state.adminFinished;
  },
}));
vi.mock('./finish-cancel', () => ({
  finishCancel: async (_db: unknown, ...args: unknown[]) => {
    state.finishes.push(args);
    return state.finished;
  },
}));

const { isAppCustomerCancel, syncUnrecordedCancel } = await import('./sync-cancel');

const db = {
  transaction: async (run: (tx: unknown) => unknown) => run('tx'),
} as unknown as ReturnType<typeof getDb>;
const START = new Date('2026-11-05T06:00:00.000Z');
const HOUR = 60 * 60 * 1000;
const NOW = new Date(START.getTime() - 30 * HOUR);
const REFUND = { cancellationId: 'c-1', amount: 12_250, reasons: ['고객 예약 취소'] };
const CONSOLE = { cancellationId: 'c-9', amount: 17_500, reasons: ['콘솔에서 취소'] };

function target(extra: Partial<RefundTarget> = {}): RefundTarget {
  return {
    voidInProgress: false,
    reservationId: 'reservation-1',
    orderId: 'order-1',
    slotId: 'slot-1',
    paymentId: 'toori-1',
    status: 'confirmed',
    paidAmount: 17_500,
    refundedAmount: 0,
    bookingAmount: 17_500,
    couponAmount: 0,
    startAt: START,
    bookedAt: new Date(START.getTime() - 40 * HOUR),
    requested: null,
    ...extra,
  };
}

beforeEach(() => {
  state.target = target();
  state.periods = [];
  state.finishes = [];
  state.finished = { refundAmount: 12_250 };
  state.adminCancels = [];
  state.adminFinished = true;
  state.cancelAlerts = [];
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('syncUnrecordedCancel', () => {
  it('앱이 보낸 고객 취소를 포트원이 나중에 처리했으면 고객 취소로 계산해 끝내고 메모와 로그를 남긴다', async () => {
    expect(await syncUnrecordedCancel(db, 'order-1', REFUND, NOW)).toBe('cancel_recorded');
    const [request, refund, now, note] = state.finishes[0];
    expect(request).toMatchObject({
      reservationId: 'reservation-1',
      band: 'over_24h',
      penaltyRate: 30,
      refundAmount: 12_250,
      penaltyAmount: 5_250,
      requestedAt: NOW,
    });
    expect(refund).toEqual(REFUND);
    expect(now).toBe(NOW);
    expect(note).toBeTruthy();
    expect(console.error).toHaveBeenCalled();
    expect(state.adminCancels).toEqual([]);
  });

  it('나중에 처리된 고객 취소도 점검으로 취소할 수 없던 시간만큼 구간을 늦춘다(A-117)', async () => {
    const now = new Date(START.getTime() - 23 * HOUR);
    await syncUnrecordedCancel(db, 'order-1', REFUND, now);
    expect(state.finishes[0][0]).toMatchObject({ band: '6h_to_24h', penaltyRate: 50 });

    state.periods = [
      {
        startsAt: new Date(START.getTime() - 28 * HOUR),
        endsAt: new Date(START.getTime() - 26 * HOUR),
      },
    ];
    await syncUnrecordedCancel(db, 'order-1', REFUND, now);
    expect(state.finishes[1][0]).toMatchObject({ band: 'over_24h', penaltyRate: 30 });
  });

  it('앱을 거치지 않은 취소는 운영자 취소로 실제 환불액을 남긴다(전액이면 확인 이유 없음)', async () => {
    expect(await syncUnrecordedCancel(db, 'order-1', CONSOLE, NOW)).toBe('cancel_recorded');
    expect(state.finishes).toEqual([]);
    expect(state.adminCancels).toEqual([
      {
        reservationId: 'reservation-1',
        orderId: 'order-1',
        slotId: 'slot-1',
        paidAmount: 17_500,
        refundAmount: 17_500,
        pgCancellationId: 'c-9',
        reviewReason: null,
        hoursBeforeStart: 30,
        now: NOW,
      },
    ]);
    expect(console.error).toHaveBeenCalled();
    // 운영자 취소 알림: 원장님과 고객 모두(11/10 #293). 고객 취소 쪽 알림은 finishCancel이 보낸다
    expect(state.cancelAlerts).toEqual([{ reservationId: 'reservation-1', by: 'admin', now: NOW }]);
  });

  it('운영자 취소가 일부만 돌려줬으면 확인 이유를 남긴다', async () => {
    await syncUnrecordedCancel(db, 'order-1', { ...CONSOLE, amount: 10_000 }, NOW);
    expect(state.adminCancels[0]).toMatchObject({
      refundAmount: 10_000,
      reviewReason: expect.stringContaining('17500원 중 10000원'),
    });
  });

  it('운영자 취소 금액을 모르면 결제액으로 남기고 확인 이유를 남긴다', async () => {
    await syncUnrecordedCancel(db, 'order-1', { ...CONSOLE, amount: null }, NOW);
    expect(state.adminCancels[0]).toMatchObject({
      refundAmount: 17_500,
      reviewReason: expect.stringContaining('알 수 없어서'),
    });
  });

  it('이미 바뀐 예약이면 운영자 취소도 cancel_known이고 알림을 부르지 않는다', async () => {
    state.adminFinished = false;
    expect(await syncUnrecordedCancel(db, 'order-1', CONSOLE, NOW)).toBe('cancel_known');
    expect(state.cancelAlerts).toEqual([]);
  });

  it('진행 중인 취소가 있으면 끝내지 않고 다시 보내게 한다', async () => {
    state.target = target({
      requested: {
        reason: 'customer_cancel',
        band: 'over_24h',
        penaltyRate: 30,
        refundAmount: 12_250,
        penaltyAmount: 5_250,
        requestedAt: NOW,
      },
    });
    expect(await syncUnrecordedCancel(db, 'order-1', REFUND, NOW)).toBe('retry');
    expect(state.finishes).toEqual([]);
  });

  it('이미 취소된 예약이면 바꾸지 않고 로그도 남기지 않는다(정상 취소 뒤에 온 웹훅)', async () => {
    state.target = target({ status: 'cancelled' });
    expect(await syncUnrecordedCancel(db, 'order-1', REFUND, NOW)).toBe('cancel_known');
    expect(state.finishes).toEqual([]);
    expect(console.error).not.toHaveBeenCalled();
  });

  it('이용 완료한 예약이면 바꾸지 않고 로그만 남긴다', async () => {
    state.target = target({ status: 'completed' });
    expect(await syncUnrecordedCancel(db, 'order-1', REFUND, NOW)).toBe('cancel_known');
    expect(state.finishes).toEqual([]);
    expect(console.error).toHaveBeenCalled();
  });

  it('예약 무효(A-108)가 진행 중이면 retry(무효 흐름이 끝낸다)', async () => {
    state.target = target({ voidInProgress: true });
    expect(await syncUnrecordedCancel(db, 'order-1', CONSOLE, NOW)).toBe('retry');
    expect(state.finishes).toEqual([]);
  });

  it('무효로 처리한 이용 완료 예약의 포트원 취소는 로그를 남기지 않는다', async () => {
    state.target = target({ status: 'completed' });
    const voided = { cancellationId: 'c-2', amount: 45_000, reasons: ['예약 무효'] };
    expect(await syncUnrecordedCancel(db, 'order-1', voided, NOW)).toBe('cancel_known');
    expect(state.finishes).toEqual([]);
    expect(console.error).not.toHaveBeenCalled();
  });

  it('방문 처리 때 뺀 옵션(S-111 ②)이나 신청한 옵션(③)을 돌려준 이용 완료 예약의 포트원 취소도 로그를 남기지 않는다', async () => {
    state.target = target({ status: 'completed' });
    const option = { cancellationId: 'c-3', amount: 10_000, reasons: ['하지 않은 옵션'] };
    expect(await syncUnrecordedCancel(db, 'order-1', option, NOW)).toBe('cancel_known');
    // 옵션을 돌려준 뒤 무효로 남은 금액을 돌려줘도 같다
    const both = { ...option, reasons: ['하지 않은 옵션', '예약 무효'] };
    expect(await syncUnrecordedCancel(db, 'order-1', both, NOW)).toBe('cancel_known');
    // 손님 신청으로 돌려준 옵션(S-111 ③)은 신청마다 사유가 다르지만 같다
    const requested = { ...option, reasons: ['받지 않은 옵션 환불 신청 q-1'] };
    expect(await syncUnrecordedCancel(db, 'order-1', requested, NOW)).toBe('cancel_known');
    expect(state.finishes).toEqual([]);
    expect(console.error).not.toHaveBeenCalled();
  });

  it('예약이 없으면 바꾸지 않고 로그를 남긴다', async () => {
    state.target = null;
    expect(await syncUnrecordedCancel(db, 'order-1', REFUND, NOW)).toBe('cancel_known');
    expect(console.error).toHaveBeenCalled();
  });

  it('먼저 기록한 요청이 있으면 cancel_known', async () => {
    state.finished = null;
    expect(await syncUnrecordedCancel(db, 'order-1', REFUND, NOW)).toBe('cancel_known');
  });
});

describe('isAppCustomerCancel', () => {
  it('끝난 취소가 모두 앱이 보낸 고객 취소일 때만 true', () => {
    expect(isAppCustomerCancel(REFUND)).toBe(true);
    expect(isAppCustomerCancel({ ...REFUND, reasons: ['고객 예약 취소', '고객 예약 취소'] })).toBe(
      true,
    );
    expect(isAppCustomerCancel({ ...REFUND, reasons: ['고객 예약 취소', '콘솔에서 취소'] })).toBe(
      false,
    );
    expect(isAppCustomerCancel({ ...REFUND, reasons: [null] })).toBe(false);
    expect(isAppCustomerCancel({ ...REFUND, reasons: [] })).toBe(false);
  });
});
