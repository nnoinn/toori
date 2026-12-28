// 취소 환불을 시작할 때 누가 했는지 남기기(onStart, S-415 MEMBER-23). 저장·포트원은 가짜로 바꾼다.
// 환불 진행의 나머지(거절·대기·이어서 하기)는 cancel.test.ts, 실제 DB는 tests/flows/manager-cancel.db.test.ts가 본다.

import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { getDb } from '@/db';

import type { RefundTarget, RequestedCancel } from './refund-store';

const state = vi.hoisted(() => ({
  steps: [] as unknown[],
  started: true,
  startError: null as Error | null,
}));

vi.mock('./refund-store', () => ({
  requestCancelRefund: async (writer: unknown) => {
    state.steps.push(['request', writer]);
    return state.started;
  },
  clearRequestedCancel: async () => true,
}));
vi.mock('./refund-payment', () => ({
  refundPayment: async () => {
    state.steps.push(['pg']);
    return { ok: true, cancellationId: 'c-1', amount: 45_000 };
  },
}));
vi.mock('./finish-cancel', () => ({
  finishCancel: async () => ({ refundAmount: 45_000 }),
  lookUpRefund: async () => ({ state: 'none' }),
}));

const { runCancelRefund } = await import('./cancel-flow');

const db = {
  transaction: (run: (tx: string) => unknown) => run('tx'),
} as unknown as ReturnType<typeof getDb>;
const NOW = new Date('2026-11-04T00:00:00.000Z');
const requested: RequestedCancel = {
  reason: 'owner_fault',
  band: null,
  penaltyRate: 0,
  refundAmount: 45_000,
  penaltyAmount: 0,
  requestedAt: NOW,
};
const target: RefundTarget = {
  voidInProgress: false,
  reservationId: 'reservation-1',
  orderId: 'order-1',
  slotId: 'slot-1',
  paymentId: 'toori-1',
  status: 'confirmed',
  paidAmount: 45_000,
  bookingAmount: 45_000,
  couponAmount: 0,
  startAt: new Date('2026-11-05T06:00:00.000Z'),
  bookedAt: NOW,
  requested: null,
};

const run = (change: Partial<RefundTarget> = {}) =>
  runCancelRefund(db, {
    target: { ...target, ...change },
    requested,
    now: NOW,
    pgReason: '원장님 사정 취소',
    onStart: async (tx) => {
      state.steps.push(['onStart', tx]);
      if (state.startError) throw state.startError;
    },
  });

beforeEach(() => {
  state.steps = [];
  state.started = true;
  state.startError = null;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('runCancelRefund의 onStart', () => {
  it('진행 중 기록과 같은 트랜잭션에서 부른 뒤 포트원에 환불을 요청한다', async () => {
    expect(await run()).toMatchObject({ ok: true });
    expect(state.steps).toEqual([['request', 'tx'], ['onStart', 'tx'], ['pg']]);
  });

  it('다른 요청이 먼저 시작했거나 시작한 취소를 이어서 하면 부르지 않는다', async () => {
    state.started = false;
    expect(await run()).toMatchObject({ ok: false, error: { code: 'CANCEL_FINISHING' } });
    expect(state.steps).toEqual([['request', 'tx']]);

    state.steps = [];
    expect(await run({ requested })).toMatchObject({ ok: true });
    expect(state.steps).toEqual([['pg']]);
  });

  it('남기지 못하면 환불을 시작하지 않는다', async () => {
    state.startError = new Error('기록 실패');
    expect(await run()).toMatchObject({ ok: false, error: { code: 'REFUND_FAILED' } });
    expect(state.steps).toEqual([
      ['request', 'tx'],
      ['onStart', 'tx'],
    ]);
  });
});
