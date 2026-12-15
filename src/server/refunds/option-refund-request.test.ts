// 받지 않은 옵션 환불 신청(S-111 ③, #825) 서버 함수. 내 예약·내 샵 예약 확인, 결과 모양(주문 순서·지금 기준 상태),
// 신청할 수 없는 이유·틀린 옵션이면 넣지 않음, 예약 줄을 잠근 트랜잭션, 원장님 알림을 본다.
// 로그인·DB·시각은 가짜로 바꿔서 DB 없이 돈다. 실제 저장은 option-refund-request-store.db.test.ts가 본다.

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fail, ok } from '@/lib/result';

import type {
  OptionRefundRequestRow,
  OptionRefundRequestTargetRow,
} from './option-refund-request-store';

const RESERVATION = '5d6e7f80-9a1b-4c2d-8e3f-405162738495';
const REQUEST = '7a8b9c0d-1e2f-4a3b-8c4d-5e6f7a8b9c0d';
const START = new Date('2026-12-14T10:00:00+09:00');
const NOW = new Date('2026-12-14T13:00:00+09:00');

const state = vi.hoisted(() => ({
  customer: null as unknown,
  owner: null as unknown,
  now: new Date(),
  target: null as OptionRefundRequestTargetRow | null,
  requests: [] as OptionRefundRequestRow[],
  insertError: null as unknown,
  steps: [] as unknown[],
  alerts: [] as unknown[],
}));

vi.mock('@/lib/request-time', () => ({ getRequestNow: async () => state.now }));
vi.mock('@/server/auth', () => ({
  requireOwner: async () => state.owner,
  requireCustomer: async () => state.customer,
}));
vi.mock('@/db', () => ({
  getDb: () => ({
    transaction: (run: (tx: string) => unknown) => {
      state.steps.push(['transaction']);
      return run('tx');
    },
  }),
}));
vi.mock('@/lib/db-error', () => ({
  violatedConstraint: (error: unknown) => (error as { constraint?: string }).constraint,
}));
vi.mock('@/server/notifications/alerts', () => ({
  notifyOptionRefundRequested: (_db: unknown, input: unknown) => state.alerts.push(input),
}));
vi.mock('./option-refund-request-store', () => ({
  OPTION_REFUND_OPEN_UNIQUE: 'option_refund_requests_open_unique',
  readOptionRefundRequestTarget: async (db: unknown, id: string, options?: unknown) => {
    state.steps.push(['readTarget', db, options]);
    return state.target && state.target.reservationId === id ? state.target : null;
  },
  readOptionRefundRequests: async (db: unknown) => {
    state.steps.push(['readRequests', db]);
    return state.requests;
  },
  insertOptionRefundRequest: async (tx: unknown, input: unknown) => {
    state.steps.push(['insert', tx, input]);
    if (state.insertError) throw state.insertError;
    return REQUEST;
  },
}));

const { getOptionRefundRequest, getOptionRefundStatus, requestOptionRefund } =
  await import('./option-refund-request');

const CUSTOMER = { userId: 'user-c', customerId: 'customer-1' };
const OWNER = { userId: 'user-o', ownerId: 'owner-1', shopId: 'shop-1' };

function target(values: Partial<OptionRefundRequestTargetRow> = {}): OptionRefundRequestTargetRow {
  return {
    reservationId: RESERVATION,
    customerId: CUSTOMER.customerId,
    shopId: OWNER.shopId,
    status: 'confirmed',
    visitResult: null,
    startAt: START,
    visitRecordedAt: null,
    cancelledAt: null,
    voidedAt: null,
    orderOptions: [
      { id: 'opt-long', name: '기장 추가', amount: 5_000 },
      { id: 'opt-clinic', name: '클리닉', amount: 10_000 },
      { id: 'opt-parts', name: '파츠', amount: 3_000 },
    ],
    refundedOptionIds: [],
    ...values,
  };
}

function request(values: Partial<OptionRefundRequestRow> = {}): OptionRefundRequestRow {
  return {
    id: REQUEST,
    status: 'answered',
    requestedAt: new Date('2026-12-14T11:00:00+09:00'),
    answerDueAt: new Date('2026-12-15T11:00:00+09:00'),
    answeredAt: new Date('2026-12-14T12:00:00+09:00'),
    answeredByAdmin: false,
    rejectReason: '클리닉은 해 드렸어요',
    // 저장 순서와 상관없이 주문 순서로 보여 준다
    items: [
      { optionId: 'opt-parts', result: 'refunded' },
      { optionId: 'opt-long', result: 'rejected' },
    ],
    ...values,
  };
}

beforeEach(() => {
  state.customer = ok(CUSTOMER);
  state.owner = ok(OWNER);
  state.now = NOW;
  state.target = target();
  state.requests = [];
  state.insertError = null;
  state.steps = [];
  state.alerts = [];
});

describe('getOptionRefundStatus (손님)', () => {
  it('로그인하지 않았으면 로그인 확인의 실패를 그대로 준다', async () => {
    state.customer = fail('UNAUTHENTICATED', '로그인해 주세요');
    expect(await getOptionRefundStatus(RESERVATION)).toEqual(
      fail('UNAUTHENTICATED', '로그인해 주세요'),
    );
  });

  it('id 모양이 틀리거나 없는 예약, 남의 예약은 모두 RESERVATION_NOT_FOUND다', async () => {
    expect((await getOptionRefundStatus('not-a-uuid')).ok).toBe(false);
    state.target = target({ customerId: 'customer-other' });
    const result = await getOptionRefundStatus(RESERVATION);
    expect(result).toEqual(fail('RESERVATION_NOT_FOUND', '예약을 찾을 수 없어요'));
    state.target = null;
    expect(await getOptionRefundStatus(RESERVATION)).toEqual(result);
  });

  it('신청할 수 있으면 남은 옵션을 주문 순서로 주고, 가장 최근 신청은 이름·금액·옵션마다 결과와 함께 준다', async () => {
    state.target = target({ refundedOptionIds: ['opt-parts'] });
    state.requests = [request()];
    expect(await getOptionRefundStatus(RESERVATION)).toEqual(
      ok({
        canRequest: true,
        blockedReason: null,
        // 방문 처리 전이라 기한이 아직 없다
        deadlineAt: null,
        // 돌려준 파츠와 거절된 기장 추가는 뺀다
        requestableOptions: [{ id: 'opt-clinic', name: '클리닉', amount: 10_000 }],
        latest: {
          id: REQUEST,
          requestedAt: '2026-12-14T02:00:00.000Z',
          answerDueAt: '2026-12-15T02:00:00.000Z',
          status: 'answered',
          options: [
            { id: 'opt-long', name: '기장 추가', amount: 5_000, result: 'rejected' },
            { id: 'opt-parts', name: '파츠', amount: 3_000, result: 'refunded' },
          ],
          rejectReason: '클리닉은 해 드렸어요',
          answeredAt: '2026-12-14T03:00:00.000Z',
        },
        serverNow: NOW.toISOString(),
      }),
    );
  });

  it('신청할 수 없으면 그 이유를 주고 신청할 옵션은 비운다. 답 기한이 지난 기다림은 운영자 확인으로 보여 준다', async () => {
    state.now = new Date('2026-12-15T11:00:00+09:00');
    state.requests = [
      request({
        status: 'pending',
        answeredAt: null,
        rejectReason: null,
        items: [{ optionId: 'opt-long', result: null }],
      }),
    ];
    const result = await getOptionRefundStatus(RESERVATION);
    expect(result.ok && result.data).toMatchObject({
      canRequest: false,
      blockedReason: 'REQUEST_PENDING',
      requestableOptions: [],
      latest: { status: 'admin_review', answeredAt: null },
    });
  });

  it('방문 처리 뒤에는 신청 기한(이의제기 접수 기한)을 준다', async () => {
    state.target = target({
      status: 'completed',
      visitResult: 'visited',
      visitRecordedAt: new Date('2026-12-14T12:00:00+09:00'),
    });
    const result = await getOptionRefundStatus(RESERVATION);
    expect(result.ok && result.data.deadlineAt).toBe(
      new Date('2026-12-16T12:00:00+09:00').toISOString(),
    );
  });
});

describe('requestOptionRefund (손님)', () => {
  it('예약 줄을 잠근 트랜잭션에서 고른 옵션을 주문 순서로 넣고, 답 기한은 24시간 뒤, 원장님에게 옵션 이름과 함께 알린다', async () => {
    const result = await requestOptionRefund({
      reservationId: RESERVATION,
      optionIds: ['opt-parts', 'opt-long'],
    });
    const due = new Date('2026-12-15T13:00:00+09:00');
    expect(result).toEqual(ok({ requestId: REQUEST, answerDueAt: due.toISOString() }));
    expect(state.steps).toEqual([
      ['transaction'],
      ['readTarget', 'tx', { lock: true }],
      ['readRequests', 'tx'],
      [
        'insert',
        'tx',
        {
          reservationId: RESERVATION,
          optionIds: ['opt-long', 'opt-parts'],
          requestedAt: NOW,
          answerDueAt: due,
        },
      ],
    ]);
    expect(state.alerts).toEqual([
      { reservationId: RESERVATION, requestId: REQUEST, optionNames: ['기장 추가', '파츠'] },
    ]);
  });

  it('신청할 수 없으면 그 이유로 막고 넣지도 알리지도 않는다', async () => {
    state.now = new Date(START.getTime() - 1);
    expect(
      await requestOptionRefund({ reservationId: RESERVATION, optionIds: ['opt-long'] }),
    ).toEqual(fail('NOT_STARTED', '서비스가 시작된 뒤에 신청할 수 있어요'));
    state.now = NOW;
    state.target = target({ visitResult: 'no_show', status: 'completed', visitRecordedAt: NOW });
    expect(
      (await requestOptionRefund({ reservationId: RESERVATION, optionIds: ['opt-long'] })).ok,
    ).toBe(false);
    expect(state.steps.some((step) => (step as unknown[])[0] === 'insert')).toBe(false);
    expect(state.alerts).toEqual([]);
  });

  it('이미 돌려준 옵션, 고르지 않은 옵션, 빈 목록, 모양이 틀린 목록은 INVALID_OPTIONS로 막는다', async () => {
    state.target = target({ refundedOptionIds: ['opt-long'] });
    const invalid = fail('INVALID_OPTIONS', '신청할 옵션을 다시 골라 주세요');
    for (const optionIds of [
      ['opt-long'],
      ['opt-unknown'],
      [],
      'opt-long' as unknown as string[],
    ]) {
      expect(await requestOptionRefund({ reservationId: RESERVATION, optionIds })).toEqual(invalid);
    }
    expect(state.steps.some((step) => (step as unknown[])[0] === 'insert')).toBe(false);
    expect(state.alerts).toEqual([]);
  });

  it('남의 예약은 RESERVATION_NOT_FOUND이고, 답을 기다리는 신청 제약에 걸리면 REQUEST_PENDING이다', async () => {
    state.target = target({ customerId: 'customer-other' });
    expect(
      await requestOptionRefund({ reservationId: RESERVATION, optionIds: ['opt-long'] }),
    ).toEqual(fail('RESERVATION_NOT_FOUND', '예약을 찾을 수 없어요'));

    state.target = target();
    state.insertError = { constraint: 'option_refund_requests_open_unique' };
    expect(
      await requestOptionRefund({ reservationId: RESERVATION, optionIds: ['opt-long'] }),
    ).toEqual(
      fail('REQUEST_PENDING', '답을 기다리는 신청이 있어요. 답이 오면 다시 신청할 수 있어요'),
    );
    expect(state.alerts).toEqual([]);

    state.insertError = new Error('다른 오류');
    await expect(
      requestOptionRefund({ reservationId: RESERVATION, optionIds: ['opt-long'] }),
    ).rejects.toThrow('다른 오류');
  });
});

describe('getOptionRefundRequest (원장님)', () => {
  it('내 샵 예약이 아니면 RESERVATION_NOT_FOUND, 신청이 없으면 null이다', async () => {
    state.owner = ok({ ...OWNER, shopId: 'shop-other' });
    expect(await getOptionRefundRequest(RESERVATION)).toEqual(
      fail('RESERVATION_NOT_FOUND', '예약을 찾을 수 없어요'),
    );
    state.owner = ok(OWNER);
    expect(await getOptionRefundRequest(RESERVATION)).toEqual(ok(null));
  });

  it('가장 최근 신청을 손님과 같은 모양에 운영자가 대신 답했는지를 더해 준다', async () => {
    state.requests = [request({ answeredByAdmin: true }), request({ id: 'older' })];
    const result = await getOptionRefundRequest(RESERVATION);
    expect(result.ok && result.data).toMatchObject({
      id: REQUEST,
      status: 'answered',
      answeredByAdmin: true,
      options: [
        { id: 'opt-long', result: 'rejected' },
        { id: 'opt-parts', result: 'refunded' },
      ],
    });
  });
});
