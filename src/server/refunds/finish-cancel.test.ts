// 환불이 끝난 취소 기록과 진행 중 취소의 결과 정하기 (W14, #222, 합의 후 취소 #320). 포트원·DB 저장은 가짜로 바꾼다. 저장 내용은 refund-store.db.test.ts가 본다.

import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';

import type { getDb } from '@/db';

import type { CancelRequest } from './refund-store';

const state = vi.hoisted(() => ({
  lookup: null as unknown,
  finishes: [] as Record<string, unknown>[],
  finished: true,
  cleared: [] as string[],
  /** 지울 진행 중 기록이 남아 있는지. 다른 쪽이 먼저 끝냈으면 false */
  hasRequested: true,
  cancelAlerts: [] as unknown[],
  agreedAlerts: [] as unknown[],
  reopened: [] as unknown[],
  /** 지우기·되돌리기가 받은 DB(트랜잭션이면 'tx') */
  writers: [] as unknown[],
  reopenError: null as Error | null,
  ownerFaultExtras: [] as unknown[],
  couponReturned: false,
  ownerFaultAlerts: [] as unknown[],
}));

vi.mock('@/server/notifications/alerts', () => ({
  notifyReservationCancelled: (
    _db: unknown,
    reservationId: string,
    options: { by: string; now: Date },
  ) => {
    state.cancelAlerts.push({ reservationId, ...options });
  },
  notifyAgreedCancelResult: (_db: unknown, input: unknown) => {
    state.agreedAlerts.push(input);
  },
  notifyOwnerFaultCancelled: (_db: unknown, reservationId: string, options: unknown) => {
    state.ownerFaultAlerts.push({ reservationId, options });
  },
}));
// 원장님 귀책 취소의 쿠폰·패널티 저장은 owner-fault-store.db.test.ts가 실제 DB로 본다
vi.mock('./owner-fault-store', () => ({
  recordOwnerFaultExtras: async (tx: unknown, input: unknown) => {
    state.ownerFaultExtras.push({ tx, input });
    return { couponReturned: state.couponReturned };
  },
}));
vi.mock('./agreed-cancel-store', () => ({
  reopenAgreedRequest: async (db: unknown, input: unknown) => {
    state.writers.push(['reopen', db]);
    if (state.reopenError) throw state.reopenError;
    state.reopened.push(input);
  },
}));

vi.mock('@/server/payments/portone', async (original) => ({
  ...(await original<typeof import('@/server/payments/portone')>()),
  getPortOnePayment: async () => state.lookup,
}));
vi.mock('./refund-store', () => ({
  finishCancelRecord: async (_tx: unknown, input: Record<string, unknown>) => {
    state.finishes.push(input);
    return state.finished;
  },
  clearRequestedCancel: async (db: unknown, reservationId: string) => {
    state.writers.push(['clear', db]);
    state.cleared.push(reservationId);
    return state.hasRequested;
  },
}));

const {
  clearUnrefundedCancel,
  finishCancel,
  lookUpCancelRefund,
  lookUpRefund,
  settleRequestedCancel,
} = await import('./finish-cancel');

const db = {
  transaction: (run: (tx: string) => unknown) => run('tx'),
} as unknown as ReturnType<typeof getDb>;
const START = new Date('2026-11-05T06:00:00.000Z');
const REQUESTED_AT = new Date('2026-11-04T00:00:00.000Z');
const NOW = new Date('2026-11-04T00:20:00.000Z');

const request: CancelRequest = {
  reservationId: 'reservation-1',
  orderId: 'order-1',
  slotId: 'slot-1',
  paymentId: 'toori-1',
  paidAmount: 45_000,
  refundedAmount: 0,
  startAt: START,
  reason: 'customer_cancel',
  band: 'over_24h',
  penaltyRate: 30,
  refundAmount: 31_500,
  penaltyAmount: 13_500,
  requestedAt: REQUESTED_AT,
};

function payment(
  cancellations: { id: string; amount: number; reason?: string }[],
  cancelInProgress = false,
): { ok: true; payment: Record<string, unknown> } {
  return { ok: true, payment: { status: 'PAID', cancellations, cancelInProgress } };
}

beforeEach(() => {
  state.lookup = payment([]);
  state.finishes = [];
  state.finished = true;
  state.cleared = [];
  state.hasRequested = true;
  state.cancelAlerts = [];
  state.agreedAlerts = [];
  state.reopened = [];
  state.writers = [];
  state.reopenError = null;
  state.ownerFaultExtras = [];
  state.couponReturned = false;
  state.ownerFaultAlerts = [];
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('finishCancel', () => {
  it('금액이 같으면 저장해 둔 값으로 끝내고, 남은 시간은 고객이 취소한 시각 기준이다', async () => {
    expect(await finishCancel(db, request, { cancellationId: 'c-1', amount: 31_500 }, NOW)).toEqual(
      { refundAmount: 31_500 },
    );
    expect(state.finishes).toEqual([
      {
        reason: 'customer_cancel',
        reservationId: 'reservation-1',
        orderId: 'order-1',
        slotId: 'slot-1',
        band: 'over_24h',
        penaltyRate: 30,
        refundAmount: 31_500,
        penaltyAmount: 13_500,
        pgCancellationId: 'c-1',
        reviewReason: null,
        hoursBeforeStart: 30,
        requestedAt: REQUESTED_AT,
        now: NOW,
      },
    ]);
    expect(console.error).not.toHaveBeenCalled();
    // 고객 취소 알림: 원장님에게 재등록 안내(S-400), 고객에게는 보내지 않는다
    expect(state.cancelAlerts).toEqual([
      { reservationId: 'reservation-1', by: 'customer', now: NOW },
    ]);
  });

  it('포트원이 금액을 알려주지 않으면 저장해 둔 금액으로 끝낸다', async () => {
    expect(await finishCancel(db, request, { cancellationId: 'c-1', amount: null }, NOW)).toEqual({
      refundAmount: 31_500,
    });
    expect(state.finishes[0]).toMatchObject({ refundAmount: 31_500, reviewReason: null });
  });

  it('금액이 다르면 실제 금액으로 끝내고 운영자 확인 이유와 로그를 남긴다', async () => {
    expect(await finishCancel(db, request, { cancellationId: 'c-1', amount: 20_000 }, NOW)).toEqual(
      { refundAmount: 20_000 },
    );
    expect(state.finishes[0]).toMatchObject({
      refundAmount: 20_000,
      penaltyAmount: 25_000,
      reviewReason: '포트원 환불액 20000원이 계산한 31500원과 달라요',
    });
    expect(console.error).toHaveBeenCalled();
  });

  it('운영자 확인 메모를 받으면 금액이 같아도 남기고, 금액이 다르면 이유를 같이 남긴다', async () => {
    const refund = { cancellationId: 'c-1', amount: 31_500 };
    await finishCancel(db, request, refund, NOW, '나중에 처리된 취소예요');
    expect(state.finishes[0]).toMatchObject({ reviewReason: '나중에 처리된 취소예요' });
    await finishCancel(db, request, { ...refund, amount: 45_000 }, NOW, '나중에 처리된 취소예요');
    expect(state.finishes[1]).toMatchObject({
      reviewReason: '나중에 처리된 취소예요. 포트원 환불액 45000원이 계산한 31500원과 달라요',
    });
  });

  it('먼저 기록한 요청이 있으면 null이고 원장님 알림을 다시 부르지 않는다', async () => {
    state.finished = false;
    expect(
      await finishCancel(db, request, { cancellationId: 'c-1', amount: 31_500 }, NOW),
    ).toBeNull();
    expect(state.cancelAlerts).toEqual([]);
  });
});

describe('lookUpRefund', () => {
  it('끝난 취소가 있으면 refunded, 처리 중이면 pending, 없으면 none', async () => {
    state.lookup = payment([{ id: 'c-1', amount: 31_500, reason: '고객 예약 취소' }]);
    expect(await lookUpRefund('toori-1')).toEqual({
      state: 'refunded',
      refund: { cancellationId: 'c-1', amount: 31_500, reasons: ['고객 예약 취소'] },
    });
    state.lookup = payment([], true);
    expect(await lookUpRefund('toori-1')).toEqual({ state: 'pending' });
    state.lookup = payment([]);
    expect(await lookUpRefund('toori-1')).toEqual({ state: 'none' });
  });

  it('묻지 못하면 pending, 포트원에 결제가 없으면 none', async () => {
    state.lookup = { ok: false, reason: 'unavailable' };
    expect(await lookUpRefund('toori-1')).toEqual({ state: 'pending' });
    state.lookup = { ok: false, reason: 'not_found' };
    expect(await lookUpRefund('toori-1')).toEqual({ state: 'none' });
  });
});

describe('settleRequestedCancel', () => {
  it('끝난 환불이 있으면 실제 금액으로 끝낸다', async () => {
    state.lookup = payment([{ id: 'c-1', amount: 31_500 }]);
    expect(await settleRequestedCancel(db, request, NOW)).toBe('finished');
    expect(state.finishes[0]).toMatchObject({ refundAmount: 31_500, pgCancellationId: 'c-1' });
    expect(state.cleared).toEqual([]);
  });

  it('끝난 환불의 금액이 다르면 운영자 확인 이유를 남기고 끝낸다', async () => {
    state.lookup = payment([{ id: 'c-1', amount: 45_000 }]);
    expect(await settleRequestedCancel(db, request, NOW)).toBe('finished');
    expect(state.finishes[0]).toMatchObject({
      refundAmount: 45_000,
      penaltyAmount: 0,
      reviewReason: expect.stringContaining('45000원'),
    });
  });

  it('환불이 없으면 진행 중 표시를 지워서 다시 취소할 수 있게 한다', async () => {
    expect(await settleRequestedCancel(db, request, NOW)).toBe('cleared');
    expect(state.cleared).toEqual(['reservation-1']);
    expect(state.finishes).toEqual([]);
  });

  it('포트원에 결제가 없어도 지운다', async () => {
    state.lookup = { ok: false, reason: 'not_found' };
    expect(await settleRequestedCancel(db, request, NOW)).toBe('cleared');
    expect(state.cleared).toEqual(['reservation-1']);
  });

  it('결제사가 처리 중이면 그대로 둔다', async () => {
    state.lookup = payment([], true);
    expect(await settleRequestedCancel(db, request, NOW)).toBe('left');
    expect(state.cleared).toEqual([]);
    expect(state.finishes).toEqual([]);
  });

  it('포트원에 묻지 못하면 그대로 둔다', async () => {
    state.lookup = { ok: false, reason: 'unavailable' };
    expect(await settleRequestedCancel(db, request, NOW)).toBe('left');
    expect(state.cleared).toEqual([]);
  });

  it('예약이 이미 바뀌었으면 진행 중 표시만 지운다', async () => {
    state.lookup = payment([{ id: 'c-1', amount: 31_500 }]);
    state.finished = false;
    expect(await settleRequestedCancel(db, request, NOW)).toBe('cleared');
    expect(state.cleared).toEqual(['reservation-1']);
  });

  it('그 사이 다른 쪽이 먼저 끝냈으면(진행 중 기록이 없음) 환불이 없다고 하지 않고 finished', async () => {
    state.lookup = payment([{ id: 'c-1', amount: 31_500 }]);
    state.finished = false;
    state.hasRequested = false;
    expect(await settleRequestedCancel(db, request, NOW)).toBe('finished');
    expect(state.cancelAlerts).toEqual([]);
  });

  const nothingToRefund = [
    ['환불이 없다', payment([])],
    ['결제가 없다', { ok: false as const, reason: 'not_found' as const }],
  ] as const;
  it.each(nothingToRefund)(
    '포트원이 %s고 답했어도, 묻는 사이 다른 쪽이 먼저 끝냈으면 finished',
    async (_, lookup) => {
      state.lookup = lookup;
      state.hasRequested = false;
      expect(await settleRequestedCancel(db, request, NOW)).toBe('finished');
      expect(state.finishes).toEqual([]);
    },
  );

  it.each([
    ['시드 주문', { paymentId: 'seed_abc' }, 31_500],
    ['시나리오 주문', { paymentId: 'scenario_user_abc' }, 31_500],
    ['돌려줄 돈 0원', { refundAmount: 0, penaltyAmount: 0, paidAmount: 0 }, 0],
  ])('%s은 포트원에 묻지 않고 끝낸다', async (_, extra, refundAmount) => {
    state.lookup = { ok: false, reason: 'unavailable' };
    expect(await settleRequestedCancel(db, { ...request, ...extra }, NOW)).toBe('finished');
    expect(state.finishes[0]).toMatchObject({ refundAmount, pgCancellationId: null });
  });
});

describe('합의 후 취소(#320)', () => {
  const agreed: CancelRequest = {
    ...request,
    reason: 'agreed_cancel',
    band: null,
    penaltyRate: 50,
    refundAmount: 22_500,
    penaltyAmount: 22_500,
  };

  it('끝내면 취소한 쪽 agreed로 기록하고 원장님에게 동의 알림(재등록 안내 없음)', async () => {
    expect(await finishCancel(db, agreed, { cancellationId: 'c-1', amount: 22_500 }, NOW)).toEqual({
      refundAmount: 22_500,
    });
    expect(state.finishes[0]).toMatchObject({
      reason: 'agreed_cancel',
      band: null,
      penaltyRate: 50,
    });
    expect(state.agreedAlerts).toEqual([
      { reservationId: 'reservation-1', requestId: 'reservation-1', result: 'agreed' },
    ]);
    expect(state.cancelAlerts).toEqual([]);
  });

  it('정리 작업이 환불이 없다고 보면 진행 중 표시를 지우고 요청을 다시 답 기다림으로 돌린다(한 트랜잭션)', async () => {
    state.lookup = payment([]);
    expect(await settleRequestedCancel(db, agreed, NOW)).toBe('cleared');
    expect(state.cleared).toEqual(['reservation-1']);
    expect(state.reopened).toEqual([{ reservationId: 'reservation-1', now: NOW }]);
    expect(state.writers).toEqual([
      ['clear', 'tx'],
      ['reopen', 'tx'],
    ]);
  });

  it('그 사이 다른 쪽이 먼저 끝냈으면 끝난 요청을 다시 답 기다림으로 돌리지 않는다', async () => {
    state.lookup = payment([{ id: 'c-1', amount: 22_500 }]);
    state.finished = false;
    state.hasRequested = false;
    expect(await settleRequestedCancel(db, agreed, NOW)).toBe('finished');
    expect(state.reopened).toEqual([]);
    expect(await clearUnrefundedCancel(db, agreed, NOW)).toBe(false);
    expect(state.reopened).toEqual([]);
  });

  it('요청 되돌리기가 실패하면 실패를 그대로 올린다(트랜잭션이 지우기도 되돌린다, 실제 DB는 agreed-cancel-store.db.test.ts)', async () => {
    state.reopenError = new Error('db down');
    await expect(clearUnrefundedCancel(db, agreed, NOW)).rejects.toThrow('db down');
    expect(state.writers).toEqual([
      ['clear', 'tx'],
      ['reopen', 'tx'],
    ]);
  });

  it('고객 취소는 지워도 요청을 건드리지 않는다', async () => {
    state.lookup = payment([]);
    expect(await settleRequestedCancel(db, request, NOW)).toBe('cleared');
    expect(state.reopened).toEqual([]);
    expect(state.writers).toEqual([['clear', 'tx']]);
  });
});

describe('원장님 귀책 취소(#419)', () => {
  const ownerFault: CancelRequest = {
    ...request,
    reason: 'owner_fault',
    band: null,
    penaltyRate: 0,
    refundAmount: 45_000,
    penaltyAmount: 0,
  };

  it('끝내면 같은 트랜잭션에서 쿠폰·패널티 기록을 남기고, 손님에게 원장님 사정 알림(재등록 안내 없음)', async () => {
    state.couponReturned = true;
    expect(
      await finishCancel(db, ownerFault, { cancellationId: 'c-1', amount: 45_000 }, NOW),
    ).toEqual({ refundAmount: 45_000 });
    expect(state.finishes).toMatchObject([
      { reason: 'owner_fault', band: null, refundAmount: 45_000, penaltyAmount: 0 },
    ]);
    expect(state.ownerFaultExtras).toEqual([
      { tx: 'tx', input: { reservationId: 'reservation-1', orderId: 'order-1', now: NOW } },
    ]);
    expect(state.ownerFaultAlerts).toEqual([
      { reservationId: 'reservation-1', options: { couponReturned: true } },
    ]);
    expect(state.cancelAlerts).toEqual([]);
    expect(state.agreedAlerts).toEqual([]);
  });

  it('먼저 기록한 요청이 있으면(false) 쿠폰·패널티 기록과 알림을 다시 하지 않는다', async () => {
    state.finished = false;
    expect(
      await finishCancel(db, ownerFault, { cancellationId: 'c-1', amount: 45_000 }, NOW),
    ).toBeNull();
    expect(state.ownerFaultExtras).toEqual([]);
    expect(state.ownerFaultAlerts).toEqual([]);
  });

  it('고객 취소는 원장님 귀책 기록을 부르지 않는다', async () => {
    await finishCancel(db, request, { cancellationId: 'c-1', amount: 31_500 }, NOW);
    expect(state.ownerFaultExtras).toEqual([]);
    expect(state.ownerFaultAlerts).toEqual([]);
  });

  it('정리 작업도 같은 길로 끝낸다(진행 중으로 남은 원장님 귀책 취소)', async () => {
    state.lookup = payment([{ id: 'c-9', amount: 45_000, reason: '원장님 사정 취소' }]);
    expect(await settleRequestedCancel(db, ownerFault, NOW)).toBe('finished');
    expect(state.ownerFaultExtras).toHaveLength(1);
    expect(state.ownerFaultAlerts).toHaveLength(1);
  });

  describe('옵션 10,000원을 이미 돌려준 예약을 시작한 뒤에 바꿈(A-104)', () => {
    const changed: CancelRequest = { ...ownerFault, refundedAmount: 10_000, refundAmount: 35_000 };
    const optionRefund = { id: 'c-option', amount: 10_000, reason: '하지 않은 옵션' };
    const thisRefund = { id: 'c-change', amount: 35_000, reason: '원장님 사정 취소' };

    it('취소 내역에서 이 취소의 사유로 보낸 환불만 찾는다. 앞선 옵션 환불을 이번 환불로 보지 않는다', async () => {
      state.lookup = payment([optionRefund]);
      expect(await lookUpCancelRefund(changed)).toEqual({ state: 'none' });
      expect(await settleRequestedCancel(db, changed, NOW)).toBe('cleared');
      expect(state.finishes).toEqual([]);

      state.lookup = payment([optionRefund, thisRefund]);
      expect(await lookUpCancelRefund(changed)).toMatchObject({
        state: 'refunded',
        refund: { cancellationId: 'c-change', amount: 35_000 },
      });
      expect(await settleRequestedCancel(db, changed, NOW)).toBe('finished');
      expect(state.finishes).toMatchObject([
        { refundAmount: 35_000, penaltyAmount: 0, reviewReason: null },
      ]);
    });

    it('앞서 돌려준 돈이 없으면 사유와 상관없이 찾는다(포트원 콘솔에서 취소한 것도 끝난 환불이다)', async () => {
      state.lookup = payment([{ id: 'c-console', amount: 45_000, reason: '콘솔에서 취소' }]);
      expect(await lookUpCancelRefund(ownerFault)).toMatchObject({
        state: 'refunded',
        refund: { cancellationId: 'c-console' },
      });
    });

    it('포트원이 돌려준 금액이 다르면 위약금은 결제액에서 앞선 환불과 이번 환불을 뺀 것이다', async () => {
      await finishCancel(db, changed, { cancellationId: 'c-change', amount: 30_000 }, NOW);
      expect(state.finishes).toMatchObject([
        { refundAmount: 30_000, penaltyAmount: 5_000, reviewReason: expect.any(String) },
      ]);
    });
  });
});
