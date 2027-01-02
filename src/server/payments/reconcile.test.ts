// 포트원 결제 목록과 우리 주문 맞춰 보기 (#1088, HOLD-25). 목록을 끝까지 읽는지, 어긋난 결제마다 무엇을 하는지, 시간이 모자라거나
// 실패하면 어떻게 남기는지 본다. 저장과 포트원은 가짜다. 견주는 규칙은 reconcile-rules.test.ts, 저장은 reconcile-store.db.test.ts,
// 실제 함수로 이은 흐름은 tests/flows/payment-reconcile.db.test.ts가 본다.

import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { getDb } from '@/db';

import type { PortOneList, PortOneLookup, PortOnePayment } from './portone';
import type { PaymentRecord } from './reconcile-rules';

const state = vi.hoisted(() => ({
  pages: [] as unknown[],
  asked: [] as unknown[],
  lookups: new Map<string, unknown>(),
  looked: [] as string[],
  records: new Map<string, unknown>(),
  refunded: [] as string[],
  marked: [] as unknown[],
  markResult: true,
  synced: [] as unknown[],
  sync: 'confirmed' as string | Error,
}));

vi.mock('./portone', () => ({
  listPortOnePayments: async (input: { page: number }) => {
    state.asked.push(input);
    return state.pages[input.page];
  },
  getPortOnePayment: async (paymentId: string) => {
    state.looked.push(paymentId);
    return state.lookups.get(paymentId) ?? { ok: false, reason: 'not_found' };
  },
}));
vi.mock('./reconcile-store', () => ({
  readPaymentRecords: async (_db: unknown, paymentIds: string[]) =>
    new Map([...state.records].filter(([paymentId]) => paymentIds.includes(paymentId))),
  readRefundedPaymentIds: async () => state.refunded,
  markRefundForReview: async (_db: unknown, ...args: unknown[]) => {
    state.marked.push(args);
    return state.markResult;
  },
}));
vi.mock('./webhook', () => ({
  syncPayment: async (_db: unknown, paymentId: string, now: Date) => {
    state.synced.push({ paymentId, now });
    if (state.sync instanceof Error) throw state.sync;
    return state.sync;
  },
}));
vi.mock('@/server/refunds/refund-payment', () => ({
  skipsPortOne: (paymentId: string) => paymentId.startsWith('seed_'),
}));

const { reconcilePayments } = await import('./reconcile');

const db = 'db' as unknown as ReturnType<typeof getDb>;
const NOW = new Date('2027-01-05T04:00:00+09:00');
const always = () => true;
const EMPTY = {
  checked: 0,
  confirmed: 0,
  autoCancelled: 0,
  cancelRecorded: 0,
  review: 0,
  unresolved: 0,
  noOrder: 0,
  left: 0,
};

const portOne = (status: string, cancelled = 0): PortOnePayment => ({
  status,
  amountTotal: 45_000,
  currency: 'KRW',
  paidAt: NOW,
  method: 'PaymentMethodCard',
  failureReason: null,
  failureCode: null,
  cancellations: cancelled > 0 ? [{ id: 'c-1', amount: cancelled, reason: null }] : [],
  cancelInProgress: false,
});
const BOOKED: PaymentRecord = {
  orderStatus: 'confirmed',
  reservationStatus: 'confirmed',
  refunds: [],
};
const FAILED: PaymentRecord = { orderStatus: 'failed', reservationStatus: null, refunds: [] };
const REFUNDED: PaymentRecord = {
  orderStatus: 'confirmed',
  reservationStatus: 'cancelled',
  refunds: [
    {
      refundId: 'refund-1',
      status: 'done',
      amount: 45_000,
      processedAt: new Date('2027-01-04T15:00:00+09:00'),
      reviewReason: null,
    },
  ],
};

/** 포트원 목록 한 쪽. 주문은 정한 것만 있다 */
function page(last: boolean, ...payments: [string, PortOnePayment][]): PortOneList {
  for (const [paymentId, payment] of payments) {
    state.lookups.set(paymentId, { ok: true, payment } satisfies PortOneLookup);
  }
  return {
    ok: true,
    payments: payments.map(([paymentId, payment]) => ({ ...payment, paymentId })),
    last,
  };
}

const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});

beforeEach(() => {
  state.pages = [];
  state.asked = [];
  state.lookups = new Map();
  state.looked = [];
  state.records = new Map();
  state.refunded = [];
  state.marked = [];
  state.markResult = true;
  state.synced = [];
  state.sync = 'confirmed';
  errorLog.mockClear();
});

describe('목록 읽기', () => {
  it('마지막 쪽까지 읽고, 맞는 결제는 세기만 한다. 두 번 온 결제는 한 번 센다', async () => {
    state.pages = [
      page(false, ['toori-1', portOne('PAID')], ['toori-2', portOne('PAID')]),
      page(true, ['toori-2', portOne('PAID')], ['toori-3', portOne('PAID')]),
    ];
    for (const id of ['toori-1', 'toori-2', 'toori-3']) state.records.set(id, BOOKED);
    expect(await reconcilePayments(db, NOW, always)).toEqual({ ...EMPTY, checked: 3 });
    const range = {
      from: new Date('2027-01-02T04:00:00+09:00'),
      until: new Date('2027-01-05T03:30:00+09:00'),
    };
    expect(state.asked).toEqual([
      { ...range, page: 0 },
      { ...range, page: 1 },
    ]);
    // 맞는 결제는 하나씩 다시 묻지 않는다
    expect(state.looked).toEqual([]);
    expect(state.synced).toEqual([]);
    expect(state.marked).toEqual([]);
  });

  it('둘째 쪽에 있는 놓친 결제도 맞추고, 두 번 와도 한 번만 한다', async () => {
    state.pages = [
      page(false, ['toori-1', portOne('PAID')], ['toori-2', portOne('PAID')]),
      page(true, ['toori-2', portOne('PAID')]),
    ];
    state.records.set('toori-1', BOOKED);
    state.records.set('toori-2', FAILED);
    expect(await reconcilePayments(db, NOW, always)).toEqual({
      ...EMPTY,
      checked: 2,
      confirmed: 1,
    });
    expect(state.synced).toEqual([{ paymentId: 'toori-2', now: NOW }]);
  });

  it('한 쪽이라도 읽지 못하면 아무것도 고치지 않고 실패로 끝낸다(다음 실행이 다시 한다)', async () => {
    state.pages = [page(false, ['toori-1', portOne('PAID')]), { ok: false }];
    state.records.set('toori-1', FAILED);
    await expect(reconcilePayments(db, NOW, always)).rejects.toThrow('읽지 못했어요');
    expect(state.synced).toEqual([]);
  });

  it('시간 안에 다 읽지 못해도 실패로 끝낸다', async () => {
    state.pages = [page(false, ['toori-1', portOne('PAID')]), page(true)];
    state.records.set('toori-1', BOOKED);
    const hasTime = vi.fn().mockReturnValueOnce(true).mockReturnValue(false);
    await expect(reconcilePayments(db, NOW, hasTime)).rejects.toThrow('시간 안에');
  });
});

describe('어긋난 결제마다 하는 일', () => {
  const one = (payment: PortOnePayment, record: PaymentRecord) => {
    state.pages = [page(true, ['toori-1', payment])];
    state.records.set('toori-1', record);
    return reconcilePayments(db, NOW, always);
  };

  it.each([
    ['confirmed', { confirmed: 1 }],
    ['autoCancelled', { autoCancelled: 1 }],
    ['cancel_recorded', { cancelRecorded: 1 }],
    ['retry', { left: 1 }],
    // 그사이 웹훅이 먼저 맞췄다
    ['settled', {}],
    ['cancel_known', {}],
  ])('놓친 결제는 웹훅과 같은 함수로 맞추고 결과(%s)를 센다', async (sync, counted) => {
    state.sync = sync;
    expect(await one(portOne('PAID'), FAILED)).toEqual({ ...EMPTY, checked: 1, ...counted });
    expect(state.synced).toHaveLength(1);
  });

  it('돌려준 돈이 기록과 다르면 돈은 건드리지 않고 그 환불 기록에 이유를 적는다', async () => {
    expect(await one(portOne('PAID'), REFUNDED)).toEqual({ ...EMPTY, checked: 1, review: 1 });
    expect(state.marked).toEqual([
      ['refund-1', '포트원이 돌려준 돈은 0원인데, 기록한 환불은 45000원이에요'],
    ]);
    expect(state.synced).toEqual([]);
  });

  it('그사이 다른 쪽이 이유를 적었으면 세지 않는다', async () => {
    state.markResult = false;
    expect(await one(portOne('PAID'), REFUNDED)).toEqual({ ...EMPTY, checked: 1 });
  });

  it('적을 환불 기록이 없으면 결제 번호를 로그에 남기고 센다', async () => {
    const used: PaymentRecord = { ...BOOKED, reservationStatus: 'completed' };
    expect(await one(portOne('CANCELLED', 45_000), used)).toEqual({
      ...EMPTY,
      checked: 1,
      unresolved: 1,
    });
    expect(errorLog).toHaveBeenCalledWith(expect.stringContaining('사람이 확인'), 'toori-1');
  });

  it('우리 주문이 없는 결제는 결제 번호를 로그에 남기고 센다', async () => {
    state.pages = [page(true, ['other-1', portOne('PAID')])];
    expect(await reconcilePayments(db, NOW, always)).toEqual({ ...EMPTY, checked: 1, noOrder: 1 });
    expect(errorLog).toHaveBeenCalledWith(expect.stringContaining('주문이 없는'), 'other-1');
    expect(state.synced).toEqual([]);
  });

  it('고치기 직전에 포트원과 기록을 다시 읽어, 목록을 읽은 뒤에 맞았으면 그대로 둔다', async () => {
    state.pages = [page(true, ['toori-1', portOne('PAID')])];
    state.records.set('toori-1', REFUNDED);
    state.lookups.set('toori-1', { ok: true, payment: portOne('CANCELLED', 45_000) });
    expect(await reconcilePayments(db, NOW, always)).toEqual({ ...EMPTY, checked: 1 });
    expect(state.marked).toEqual([]);
  });

  it('다시 물을 때 포트원이 답하지 않으면 그대로 두고 다음 날 본다', async () => {
    state.pages = [page(true, ['toori-1', portOne('PAID')])];
    state.records.set('toori-1', REFUNDED);
    state.lookups.set('toori-1', { ok: false, reason: 'unavailable' });
    expect(await reconcilePayments(db, NOW, always)).toEqual({ ...EMPTY, checked: 1, left: 1 });
    expect(state.marked).toEqual([]);
  });

  it('한 건이 실패해도 나머지를 계속한다', async () => {
    state.pages = [page(true, ['toori-1', portOne('PAID')], ['toori-2', portOne('PAID')])];
    state.records.set('toori-1', FAILED);
    state.records.set('toori-2', REFUNDED);
    state.sync = new Error('boom');
    expect(await reconcilePayments(db, NOW, always)).toEqual({
      ...EMPTY,
      checked: 2,
      left: 1,
      review: 1,
    });
  });

  it('시간이 모자라면 남은 수를 적는다(있으면 오늘 끝내지 못한 것이다)', async () => {
    state.pages = [
      page(
        true,
        ['toori-1', portOne('PAID')],
        ['toori-2', portOne('PAID')],
        ['toori-3', portOne('PAID')],
      ),
    ];
    for (const id of ['toori-1', 'toori-2', 'toori-3']) state.records.set(id, FAILED);
    const hasTime = vi
      .fn()
      .mockReturnValueOnce(true)
      .mockReturnValueOnce(true)
      .mockReturnValue(false);
    expect(await reconcilePayments(db, NOW, hasTime)).toEqual({
      ...EMPTY,
      checked: 3,
      confirmed: 1,
      postponed: 2,
    });
  });
});

describe('목록에 나오지 않는 환불', () => {
  it('환불했다고 적었는데 포트원 목록에 없으면 하나씩 물어본다. 시드 주문과 이미 본 결제는 묻지 않는다', async () => {
    state.pages = [page(true, ['toori-1', portOne('CANCELLED', 45_000)])];
    state.records.set('toori-1', REFUNDED);
    state.records.set('toori-old', REFUNDED);
    state.lookups.set('toori-old', { ok: true, payment: portOne('PAID') });
    state.refunded = ['toori-1', 'toori-old', 'seed_1'];
    expect(await reconcilePayments(db, NOW, always)).toEqual({ ...EMPTY, checked: 2, review: 1 });
    expect(state.marked).toHaveLength(1);
  });

  it('포트원에 그 결제가 아예 없으면 사람이 확인한다', async () => {
    state.pages = [page(true)];
    state.records.set('toori-gone', REFUNDED);
    state.refunded = ['toori-gone'];
    expect(await reconcilePayments(db, NOW, always)).toEqual({
      ...EMPTY,
      checked: 1,
      unresolved: 1,
    });
  });
});
