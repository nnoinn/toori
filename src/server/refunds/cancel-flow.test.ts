// 취소 환불을 시작할 때 누가 했는지 남기기(onStart, S-415 MEMBER-23)와, 이미 일부 돌려준 결제의 남은 금액(A-104). 저장·포트원은 가짜로 바꾼다.
// 환불 진행의 나머지(거절·대기·이어서 하기)는 cancel.test.ts, 실제 DB는 tests/flows/manager-cancel.db.test.ts가 본다.

import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { getDb } from '@/db';

import type { RefundTarget, RequestedCancel } from './refund-store';

const state = vi.hoisted(() => ({
  steps: [] as unknown[],
  started: true,
  startError: null as Error | null,
  payments: [] as unknown[],
  pgResult: null as unknown,
  lookups: [] as unknown[],
}));

vi.mock('./refund-store', () => ({
  requestCancelRefund: async (writer: unknown) => {
    state.steps.push(['request', writer]);
    return state.started;
  },
  clearRequestedCancel: async () => true,
}));
vi.mock('./refund-payment', () => ({
  refundPayment: async (input: unknown) => {
    state.steps.push(['pg']);
    state.payments.push(input);
    return state.pgResult;
  },
}));
vi.mock('./finish-cancel', () => ({
  finishCancel: async () => ({ refundAmount: 45_000 }),
  lookUpCancelRefund: async (request: unknown) => {
    state.lookups.push(request);
    return { state: 'none' };
  },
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
  refundedAmount: 0,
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
  state.payments = [];
  state.pgResult = { ok: true, cancellationId: 'c-1', amount: 45_000 };
  state.lookups = [];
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

describe('runCancelRefund의 환불 금액', () => {
  it('취소할 수 있는 금액은 결제액에서 이미 돌려준 금액을 뺀 것이다. 돌려준 것이 없으면 결제액 그대로다', async () => {
    await run();
    await run({ refundedAmount: 10_000 });
    const sent = {
      paymentId: 'toori-1',
      paidAmount: 45_000,
      refundAmount: 45_000,
      reason: '원장님 사정 취소',
    };
    expect(state.payments).toEqual([
      { ...sent, cancellableAmount: 45_000 },
      { ...sent, cancellableAmount: 35_000 },
    ]);
  });

  it('포트원이 거절하면 이미 돌려준 금액과 취소 이유를 넘겨 이 취소의 환불을 찾는다', async () => {
    state.pgResult = { ok: false, reason: 'rejected' };
    expect(await run({ refundedAmount: 10_000 })).toMatchObject({
      ok: false,
      error: { code: 'REFUND_FAILED' },
    });
    expect(state.lookups).toMatchObject([
      { paymentId: 'toori-1', refundedAmount: 10_000, reason: 'owner_fault' },
    ]);
  });
});
