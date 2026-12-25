// 하지 않은 옵션 돌려주기(S-111 ②, #659)의 환불 진행과 정리 작업. 포트원에 보내는 값(사유 '하지 않은 옵션', 지금 취소할 수 있는 금액),
// 결과별 처리(끝냄·기다림), 거절 뒤 취소 내역에서 옵션 환불만 고르는지, 거절이어도 기록을 지우지 않고 정리 작업이 다시 요청하는지 본다.
// 포트원·저장·알림은 가짜로 바꾼다. 저장 자체는 option-refund-store.db.test.ts가 실제 DB로 본다.

import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { getDb } from '@/db';
import type { PortOneCancel, PortOneLookup } from '@/server/payments/portone';

const state = vi.hoisted(() => ({
  steps: [] as unknown[],
  /** 차례로 돌려줄 환불 결과. 비면 refund */
  refundQueue: [] as unknown[],
  refund: null as unknown,
  lookup: null as unknown,
  /** 차례로 돌려줄 조회 결과. 비면 lookup */
  lookupQueue: [] as unknown[],
  target: null as unknown,
  readError: null as Error | null,
  finished: true,
  finishError: null as Error | null,
  stale: [] as unknown[],
  staleReads: [] as unknown[],
  counts: [] as unknown[],
}));

vi.mock('@/server/policy', () => ({
  ORDER_SWEEP_BATCH: 20,
  PAYMENTS_SWEEP_MINUTES: 10,
  STALE_CANCEL_MINUTES: 5,
}));
vi.mock('@/server/payments/portone', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/server/payments/portone')>()),
  getPortOnePayment: async (paymentId: string) => {
    state.steps.push(['lookup', paymentId]);
    return state.lookupQueue.length > 0 ? state.lookupQueue.shift() : state.lookup;
  },
}));
vi.mock('./refund-payment', async (importOriginal) => {
  const original = await importOriginal<typeof import('./refund-payment')>();
  return {
    ...original,
    refundPayment: async (input: { paymentId: string; refundAmount: number }) => {
      state.steps.push(['refund', input]);
      // 시드·시나리오 주문은 진짜 refundPayment처럼 포트원을 부르지 않고 끝난다
      if (original.skipsPortOne(input.paymentId, input.refundAmount)) {
        return { ok: true, cancellationId: null, amount: input.refundAmount };
      }
      return state.refundQueue.length > 0 ? state.refundQueue.shift() : state.refund;
    },
  };
});
vi.mock('./option-refund-store', () => ({
  readOptionRefund: async (_db: unknown, reservationId: string) => {
    state.steps.push(['read', reservationId]);
    if (state.readError) throw state.readError;
    return state.target;
  },
  readOptionRequestRefund: async (_db: unknown, requestId: string) => {
    state.steps.push(['read-request', requestId]);
    if (state.readError) throw state.readError;
    return state.target;
  },
  readStaleOptionRefunds: async (_db: unknown, input: unknown) => {
    state.staleReads.push(input);
    const { limit, offset = 0 } = input as { limit: number; offset?: number };
    return state.stale.slice(offset, offset + limit);
  },
  finishOptionRefund: async (tx: unknown, input: unknown) => {
    state.steps.push(['finish', tx, input]);
    if (state.finishError) throw state.finishError;
    return state.finished;
  },
}));
// 쌓인 수만 가짜로 주고, 이번에 볼 차례는 진짜 규칙(sweep-turn.ts)으로 정한다
vi.mock('./sweep-turn-store', () => ({
  countStaleRefunds: async (_db: unknown, input: unknown) => {
    state.counts.push(input);
    return state.stale.length;
  },
}));
vi.mock('@/server/notifications/alerts', () => ({
  notifyOptionSkippedRefund: (_db: unknown, reservationId: string, input: unknown) => {
    state.steps.push(['notify', reservationId, input]);
  },
}));

const {
  runOptionRequestRefund,
  runOptionSkippedRefund,
  settleStaleOptionRefund,
  sweepStaleOptionRefunds,
} = await import('./option-refund-flow');

const db = {
  transaction: async (run: (tx: string) => unknown) => run('tx'),
} as unknown as ReturnType<typeof getDb>;
const NOW = new Date('2026-12-10T06:00:00.000Z');

/** 판매가 40,000원 + 옵션 15,000원을 쿠폰 없이 55,000원 결제, 원장님이 클리닉 10,000원을 뺀 예약 */
const TARGET = {
  reservationId: 'r-1',
  orderId: 'order-1',
  paymentId: 'toori-1',
  paidAmount: 55_000,
  refundedAmount: 0,
  refundAmount: 10_000,
  optionRequestId: null as string | null,
  optionNames: ['클리닉'],
};

const paid = (cancellations: { id: string; amount: number | null; reason: string }[]) =>
  ({
    ok: true,
    payment: {
      status: 'PARTIAL_CANCELLED',
      amountTotal: 55_000,
      failureReason: null,
      failureCode: null,
      cancellations,
      cancelInProgress: false,
    },
  }) as unknown as PortOneLookup;

const names = () => state.steps.map((step) => (step as unknown[])[0]);

beforeEach(() => {
  state.steps = [];
  state.refundQueue = [];
  state.refund = { ok: true, cancellationId: 'c-option', amount: 10_000 } satisfies PortOneCancel;
  state.lookup = paid([]);
  state.lookupQueue = [];
  state.target = TARGET;
  state.readError = null;
  state.finished = true;
  state.finishError = null;
  state.stale = [];
  state.staleReads = [];
  state.counts = [];
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('runOptionSkippedRefund', () => {
  it('뺀 옵션 금액만 사유 "하지 않은 옵션"으로, 지금 취소할 수 있는 금액과 같이 보내고 끝나면 손님에게 알린다', async () => {
    expect(await runOptionSkippedRefund(db, 'r-1', NOW)).toEqual({
      state: 'finished',
      refundAmount: 10_000,
    });
    expect(state.steps).toEqual([
      ['read', 'r-1'],
      [
        'refund',
        {
          paymentId: 'toori-1',
          paidAmount: 55_000,
          refundAmount: 10_000,
          reason: '하지 않은 옵션',
          cancellableAmount: 55_000,
        },
      ],
      [
        'finish',
        'tx',
        {
          reservationId: 'r-1',
          orderId: 'order-1',
          optionRequestId: null,
          refundAmount: 10_000,
          fullyRefunded: false,
          pgCancellationId: 'c-option',
          reviewReason: null,
          now: NOW,
        },
      ],
      ['notify', 'r-1', { refundAmount: 10_000, optionNames: ['클리닉'], optionRequestId: null }],
    ]);
  });

  it('이미 돌려준 금액이 있으면 지금 취소할 수 있는 금액에서 빼고, 이번 환불로 다 돌려주면 fullyRefunded', async () => {
    // 쿠폰으로 14,000원 결제, 앞서 4,000원을 돌려준 주문에서 남은 10,000원을 돌려준다
    state.target = { ...TARGET, paidAmount: 14_000, refundedAmount: 4_000 };
    await runOptionSkippedRefund(db, 'r-1', NOW);
    expect(state.steps[1]).toEqual([
      'refund',
      expect.objectContaining({ paidAmount: 14_000, cancellableAmount: 10_000 }),
    ]);
    expect(state.steps[2]).toEqual([
      'finish',
      'tx',
      expect.objectContaining({ fullyRefunded: true }),
    ]);
  });

  it('돌려줄 옵션 환불이 없으면(돌려줄 돈이 없었음) 포트원을 부르지 않고 none', async () => {
    state.target = null;
    expect(await runOptionSkippedRefund(db, 'r-1', NOW)).toEqual({ state: 'none' });
    expect(names()).toEqual(['read']);
  });

  it('포트원이 금액을 알려주지 않으면 저장한 금액으로 끝낸다', async () => {
    state.refund = { ok: true, cancellationId: 'c-option', amount: null };
    expect(await runOptionSkippedRefund(db, 'r-1', NOW)).toEqual({
      state: 'finished',
      refundAmount: 10_000,
    });
    expect(state.steps[2]).toEqual([
      'finish',
      'tx',
      expect.objectContaining({ refundAmount: 10_000, reviewReason: null }),
    ]);
  });

  it('포트원이 돌려준 금액이 계산과 다르면 실제 금액으로 끝내고 운영자 확인 이유를 남긴다', async () => {
    state.refund = { ok: true, cancellationId: 'c-option', amount: 9_000 };
    expect(await runOptionSkippedRefund(db, 'r-1', NOW)).toEqual({
      state: 'finished',
      refundAmount: 9_000,
    });
    expect(state.steps[2]).toEqual([
      'finish',
      'tx',
      expect.objectContaining({
        refundAmount: 9_000,
        reviewReason: '포트원 환불액 9000원이 계산한 10000원과 달라요',
      }),
    ]);
    expect(state.steps[3]).toEqual([
      'notify',
      'r-1',
      expect.objectContaining({ refundAmount: 9_000 }),
    ]);
    expect(console.error).toHaveBeenCalledWith(
      '[option-refund] 돌려준 금액이 계산과 달라 운영자 확인이 필요해요:',
      'r-1',
      '',
    );
  });

  it.each(['pending', 'unavailable'] as const)(
    '결과를 기다리거나 모르면(%s) 진행 중으로 두고 pending',
    async (reason) => {
      state.refund = { ok: false, reason };
      expect(await runOptionSkippedRefund(db, 'r-1', NOW)).toEqual({ state: 'pending' });
      expect(names()).toEqual(['read', 'refund']);
    },
  );

  it('거절됐어도 취소 내역에 옵션 환불이 있으면 그것만 더해서 끝낸다(다른 사유 환불은 빼고)', async () => {
    state.refund = { ok: false, reason: 'rejected' };
    state.lookup = paid([
      { id: 'c-other', amount: 3_000, reason: '예약 무효' },
      { id: 'c-option', amount: 10_000, reason: '하지 않은 옵션' },
    ]);
    expect(await runOptionSkippedRefund(db, 'r-1', NOW)).toEqual({
      state: 'finished',
      refundAmount: 10_000,
    });
    expect(state.steps[3]).toEqual([
      'finish',
      'tx',
      expect.objectContaining({ refundAmount: 10_000, pgCancellationId: 'c-option' }),
    ]);
  });

  it('거절됐고 옵션 환불이 없어도 기록을 지우지 않고 pending(정리 작업이 다시 요청한다)', async () => {
    state.refund = { ok: false, reason: 'rejected' };
    state.lookup = paid([{ id: 'c-other', amount: 3_000, reason: '예약 무효' }]);
    expect(await runOptionSkippedRefund(db, 'r-1', NOW)).toEqual({ state: 'pending' });
    expect(names()).toEqual(['read', 'refund', 'lookup']);
    // 오류로 멈춘 것이 아니라 거절을 알고 남겨 둔 것이다
    expect(vi.mocked(console.error).mock.calls).toEqual([
      ['[option-refund] 포트원이 거절해서 정리 작업이 다시 요청해요:', 'r-1', ''],
    ]);
  });

  it('그 사이 다른 쪽이 끝냈으면 already이고 알림은 보내지 않는다', async () => {
    state.finished = false;
    expect(await runOptionSkippedRefund(db, 'r-1', NOW)).toEqual({ state: 'already' });
    expect(names()).not.toContain('notify');
  });

  it('읽기나 환불 뒤 저장이 실패해도 던지지 않고 pending(방문 처리는 이미 저장됐다)', async () => {
    state.finishError = new Error('연결 끊김');
    expect(await runOptionSkippedRefund(db, 'r-1', NOW)).toEqual({ state: 'pending' });
    expect(names()).toEqual(['read', 'refund', 'finish']);

    state.steps = [];
    state.readError = new TypeError('연결 끊김');
    expect(await runOptionSkippedRefund(db, 'r-1', NOW)).toEqual({ state: 'pending' });
    expect(names()).toEqual(['read']);
    // 개인정보 없이 예약 id와 오류 이름만 남긴다
    expect(vi.mocked(console.error).mock.calls).toEqual([
      ['[option-refund] 환불 진행 실패:', 'r-1', 'Error'],
      ['[option-refund] 환불 진행 실패:', 'r-1', 'TypeError'],
    ]);
  });
});

describe('runOptionRequestRefund (손님 신청으로 돌려주기, S-111 ③)', () => {
  const REQUEST_REASON = '받지 않은 옵션 환불 신청 req-1';

  beforeEach(() => {
    state.target = { ...TARGET, optionRequestId: 'req-1', optionNames: ['기장 추가'] };
  });

  it('그 신청의 환불을 신청마다 다른 사유로 보내고, 끝내기·알림도 그 신청 것으로 한다', async () => {
    expect(await runOptionRequestRefund(db, 'req-1', NOW)).toEqual({
      state: 'finished',
      refundAmount: 10_000,
    });
    expect(state.steps).toEqual([
      ['read-request', 'req-1'],
      ['refund', expect.objectContaining({ reason: REQUEST_REASON, refundAmount: 10_000 })],
      ['finish', 'tx', expect.objectContaining({ reservationId: 'r-1', optionRequestId: 'req-1' })],
      [
        'notify',
        'r-1',
        { refundAmount: 10_000, optionNames: ['기장 추가'], optionRequestId: 'req-1' },
      ],
    ]);
  });

  it('포트원이 거절하면 취소 내역에서 그 신청의 사유만 찾는다(방문 처리 때 뺀 옵션 환불과 섞지 않는다)', async () => {
    state.refund = { ok: false, reason: 'rejected' };
    state.lookup = paid([{ id: 'c-visit', amount: 10_000, reason: '하지 않은 옵션' }]);
    expect(await runOptionRequestRefund(db, 'req-1', NOW)).toEqual({ state: 'pending' });
    expect(names()).not.toContain('finish');

    state.steps = [];
    state.lookup = paid([
      { id: 'c-visit', amount: 10_000, reason: '하지 않은 옵션' },
      { id: 'c-request', amount: 10_000, reason: REQUEST_REASON },
    ]);
    expect(await runOptionRequestRefund(db, 'req-1', NOW)).toEqual({
      state: 'finished',
      refundAmount: 10_000,
    });
    expect(state.steps).toContainEqual([
      'finish',
      'tx',
      expect.objectContaining({ pgCancellationId: 'c-request' }),
    ]);
  });

  it('진행 중 환불이 없으면(돌려줄 돈이 없었음) none, 읽다 실패해도 던지지 않는다', async () => {
    state.target = null;
    expect(await runOptionRequestRefund(db, 'req-1', NOW)).toEqual({ state: 'none' });
    state.readError = new Error('연결 끊김');
    expect(await runOptionRequestRefund(db, 'req-1', NOW)).toEqual({ state: 'pending' });
  });
});

describe('sweepStaleOptionRefunds', () => {
  const stale = (reservationId: string, paymentId = 'toori-1') => ({
    ...TARGET,
    reservationId,
    orderId: `order-${reservationId}`,
    paymentId,
  });

  it('5분 넘은 진행 중 옵션 환불을 20건까지 읽는다', async () => {
    expect(await sweepStaleOptionRefunds(db, NOW)).toEqual({ checked: 0, finished: 0, left: 0 });
    expect(state.staleReads).toEqual([
      { requestedBefore: new Date('2026-12-10T05:55:00.000Z'), limit: 20, offset: 0 },
    ]);
    expect(state.counts).toEqual([
      { reasons: ['option_skipped'], requestedBefore: new Date('2026-12-10T05:55:00.000Z') },
    ]);
  });

  it('못 끝내는 옵션 환불이 20건 쌓여도 그 뒤의 것은 다음 실행이 본다(#1023 서-6)', async () => {
    const ids = Array.from({ length: 21 }, (_, index) => `o${index + 1}`);
    state.stale = ids.map((id) => stale(id, `pay-${id}`));
    state.lookup = { ok: false, reason: 'unavailable' };
    await sweepStaleOptionRefunds(db, NOW);
    await sweepStaleOptionRefunds(db, new Date(NOW.getTime() + 10 * 60 * 1000));
    const seen = (state.steps as [string, unknown][])
      .filter(([name]) => name === 'lookup')
      .map(([, id]) => id);
    expect(new Set(seen)).toEqual(new Set(ids.map((id) => `pay-${id}`)));
  });

  it('취소 내역에 있으면 포트원을 다시 부르지 않고 끝내고, 처리 중이면 기다린다', async () => {
    state.stale = [stale('a'), stale('b')];
    state.lookupQueue = [
      paid([{ id: 'c-option', amount: 10_000, reason: '하지 않은 옵션' }]),
      { ok: false, reason: 'unavailable' },
    ];
    expect(await sweepStaleOptionRefunds(db, NOW)).toEqual({ checked: 2, finished: 1, left: 1 });
    expect(names()).not.toContain('refund');
    expect(state.steps).toContainEqual([
      'finish',
      'tx',
      expect.objectContaining({ reservationId: 'a', pgCancellationId: 'c-option' }),
    ]);
  });

  it('취소 내역에 없으면 다시 요청해서 끝낸다(거절된 요청을 지우지 않고 이어서 한다)', async () => {
    state.stale = [stale('a')];
    state.lookup = paid([]);
    expect(await sweepStaleOptionRefunds(db, NOW)).toEqual({ checked: 1, finished: 1, left: 0 });
    expect(names()).toEqual(['lookup', 'refund', 'finish', 'notify']);
  });

  it('다시 요청해도 거절이면 남겨 두고(left) 다음 실행이 또 한다', async () => {
    state.stale = [stale('a')];
    state.refund = { ok: false, reason: 'rejected' };
    expect(await sweepStaleOptionRefunds(db, NOW)).toEqual({ checked: 1, finished: 0, left: 1 });
    expect(names()).toEqual(['lookup', 'refund', 'lookup']);
  });

  it('그 사이 다른 쪽이 끝낸 것은 끝난 것으로 센다', async () => {
    state.stale = [stale('a')];
    state.lookup = paid([{ id: 'c-option', amount: 10_000, reason: '하지 않은 옵션' }]);
    state.finished = false;
    expect(await sweepStaleOptionRefunds(db, NOW)).toEqual({ checked: 1, finished: 1, left: 0 });
  });

  it('한 건이 실패해도 남겨 두고 다음 건을 계속한다', async () => {
    state.stale = [stale('a'), stale('b')];
    state.lookup = paid([{ id: 'c-option', amount: 10_000, reason: '하지 않은 옵션' }]);
    state.finishError = new Error('연결 끊김');
    expect(await sweepStaleOptionRefunds(db, NOW)).toEqual({ checked: 2, finished: 0, left: 2 });
    expect(vi.mocked(console.error).mock.calls).toEqual([
      ['[option-refund] 옵션 환불 정리 실패:', 'a', 'Error'],
      ['[option-refund] 옵션 환불 정리 실패:', 'b', 'Error'],
    ]);
  });

  it('시드·시나리오 주문은 포트원에 묻지 않고 저장한 금액으로 끝낸다', async () => {
    state.stale = [stale('a', 'seed_order_1')];
    expect(await sweepStaleOptionRefunds(db, NOW)).toEqual({ checked: 1, finished: 1, left: 0 });
    expect(names()).not.toContain('lookup');
    expect(state.steps).toContainEqual([
      'finish',
      'tx',
      expect.objectContaining({ refundAmount: 10_000, pgCancellationId: null }),
    ]);
  });
});

describe('settleStaleOptionRefund (운영자 [다시 시도])', () => {
  it('정리 작업과 같이 취소 내역을 보고, 있으면 다시 요청하지 않고 끝낸다(finished)', async () => {
    state.lookup = paid([{ id: 'c-option', amount: 10_000, reason: '하지 않은 옵션' }]);
    expect(await settleStaleOptionRefund(db, TARGET, NOW)).toBe('finished');
    expect(names()).toEqual(['lookup', 'finish', 'notify']);
  });

  it('그 사이 다른 쪽이 끝냈어도 finished', async () => {
    state.lookup = paid([{ id: 'c-option', amount: 10_000, reason: '하지 않은 옵션' }]);
    state.finished = false;
    expect(await settleStaleOptionRefund(db, TARGET, NOW)).toBe('finished');
  });

  it('취소 내역에 없으면 다시 요청하고, 그래도 거절이면 남겨 둔다(left)', async () => {
    state.refund = { ok: false, reason: 'rejected' };
    expect(await settleStaleOptionRefund(db, TARGET, NOW)).toBe('left');
    expect(names()).toEqual(['lookup', 'refund', 'lookup']);
  });

  it('포트원에 물어볼 수 없으면 left', async () => {
    state.lookup = { ok: false, reason: 'unavailable' };
    expect(await settleStaleOptionRefund(db, TARGET, NOW)).toBe('left');
    expect(names()).toEqual(['lookup']);
  });

  it('저장이 실패하면 던진다(부르는 쪽이 left로 기록한다)', async () => {
    state.lookup = paid([{ id: 'c-option', amount: 10_000, reason: '하지 않은 옵션' }]);
    state.finishError = new Error('연결 끊김');
    await expect(settleStaleOptionRefund(db, TARGET, NOW)).rejects.toThrow('연결 끊김');
  });
});
