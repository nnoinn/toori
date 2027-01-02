// 받지 않은 옵션 환불 신청(S-111 ③, #825) 서버 함수. 내 예약·내 샵 예약 확인, 결과 모양(주문 순서·지금 기준 상태),
// 신청할 수 없는 이유·틀린 옵션이면 넣지 않음, 예약 줄을 잠근 트랜잭션, 원장님 알림을 본다.
// 원장님 답하기(respondOptionRefund)는 막는 이유, 저장에 넘기는 값(옵션마다 결과·돌려준 옵션 전부·돌려줄 금액), 저장 뒤 환불·거절 알림을 본다.
// 로그인·DB·시각은 가짜로 바꿔서 DB 없이 돈다. 실제 저장은 option-refund-request-store.db.test.ts가 본다.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fail, ok } from '@/lib/result';
import type { PausedPeriod } from '@/server/maintenance/extend';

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
  periods: [] as PausedPeriod[],
  target: null as OptionRefundRequestTargetRow | null,
  requests: [] as OptionRefundRequestRow[],
  insertError: null as unknown,
  payment: null as unknown,
  answered: true,
  steps: [] as unknown[],
  alerts: [] as unknown[],
  recorded: [] as unknown[],
  recordError: null as unknown,
}));

vi.mock('@/lib/request-time', () => ({ getRequestNow: async () => state.now }));
vi.mock('@/server/auth', async () => ({
  canHandleDesigner: (await import('@/server/auth/designer-scope')).canHandleDesigner,
  requireMember: async () => state.owner,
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
// 점검이 없는 평소 상태(A-117). 점검 중은 아래 '서비스 점검' 테스트가 비상 스위치로 켠다
vi.mock('@/server/maintenance/store', () => ({ readOpenMaintenance: async () => null }));
// 예약해 둔 점검(A-117). 답 기한에서 그 시간을 뺀다
vi.mock('@/server/maintenance/periods', async () => {
  const { extendDeadline } = await import('@/server/maintenance/extend');
  return {
    extendByPauses: async (_db: unknown, from: Date, due: Date) =>
      extendDeadline(from, due, state.periods),
  };
});
vi.mock('@/lib/db-error', () => ({
  violatedConstraint: (error: unknown) => (error as { constraint?: string }).constraint,
}));
vi.mock('@/server/notifications/alerts', () => ({
  notifyOptionRefundRequested: (_db: unknown, input: unknown) => state.alerts.push(input),
  notifyOptionRefundRejected: (_db: unknown, input: unknown) =>
    state.alerts.push(['rejected', input]),
}));
// 샵 작업 기록(S-415 MEMBER-18). 저장과 같은 트랜잭션에서 누가 무엇을 했다고 넘기는지만 본다(실제 저장은 shop-actions의 DB 테스트)
vi.mock('@/server/shop-actions', () => ({
  recordShopActions: async (tx: unknown, actor: unknown, entries: unknown) => {
    if (state.recordError) throw state.recordError;
    state.recorded.push({ tx, actor, entries });
  },
}));
vi.mock('./option-refund-flow', () => ({
  runOptionRequestRefund: async (_db: unknown, requestId: string, now: Date) => {
    state.steps.push(['runRefund', requestId, now]);
    return { state: 'finished', refundAmount: 0 };
  },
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
  readOptionRefundPayment: async (tx: unknown) => {
    state.steps.push(['readPayment', tx]);
    return state.payment;
  },
  answerOptionRefundRequest: async (tx: unknown, input: unknown) => {
    state.steps.push(['answer', tx, input]);
    return state.answered;
  },
  addOptionRequestRefund: async (tx: unknown, input: unknown) => {
    state.steps.push(['addRefund', tx, input]);
  },
}));

const { getOptionRefundRequest, getOptionRefundStatus, requestOptionRefund, respondOptionRefund } =
  await import('./option-refund-request');

const CUSTOMER = { userId: 'user-c', customerId: 'customer-1' };
const OWNER = {
  userId: 'user-o',
  ownerId: 'owner-1',
  shopId: 'shop-1',
  role: 'owner',
  designerId: null,
};

function target(values: Partial<OptionRefundRequestTargetRow> = {}): OptionRefundRequestTargetRow {
  return {
    reservationId: RESERVATION,
    customerId: CUSTOMER.customerId,
    shopId: OWNER.shopId,
    designerId: null,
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
    escalatedAt: null,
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
  state.periods = [];
  state.customer = ok(CUSTOMER);
  state.owner = ok(OWNER);
  state.now = NOW;
  state.target = target();
  state.requests = [];
  state.insertError = null;
  state.payment = {
    orderId: 'order-1',
    paidAmount: 58_000,
    refundedAmount: 3_000,
    refundInProgress: false,
  };
  state.answered = true;
  state.steps = [];
  state.alerts = [];
  state.recorded = [];
  state.recordError = null;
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

  it('점검이 예약돼 있으면 그 시간을 빼고 24시간을 준다(A-117, OPS-33)', async () => {
    state.periods = [
      {
        startsAt: new Date('2026-12-15T02:00:00+09:00'),
        endsAt: new Date('2026-12-15T04:00:00+09:00'),
      },
    ];
    const answerDueAt = new Date('2026-12-15T15:00:00+09:00');
    expect(
      await requestOptionRefund({ reservationId: RESERVATION, optionIds: ['opt-long'] }),
    ).toEqual(ok({ requestId: REQUEST, answerDueAt: answerDueAt.toISOString() }));
    expect(state.steps).toContainEqual(['insert', 'tx', expect.objectContaining({ answerDueAt })]);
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

  it('디자이너는 자기 디자이너 예약의 신청만 본다. 매니저는 모두 본다(MEMBER-07)', async () => {
    const read = async (member: object, designerId: string | null) => {
      state.owner = ok({ ...OWNER, ...member });
      state.target = target({ designerId });
      const result = await getOptionRefundRequest(RESERVATION);
      return result.ok ? 'ok' : result.error.code;
    };
    const designer = { role: 'designer', designerId: 'minji' };
    expect(await read(designer, 'minji')).toBe('ok');
    expect(await read(designer, 'seoyeon')).toBe('RESERVATION_NOT_FOUND');
    expect(await read(designer, null)).toBe('RESERVATION_NOT_FOUND');
    expect(await read({ ...designer, role: 'manager' }, 'seoyeon')).toBe('ok');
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

describe('respondOptionRefund (원장님 답하기)', () => {
  // 12/14 10:00 시작, 12:00 방문 완료(파츠는 방문 때 빼서 돌려줌), 12:30 손님이 기장 추가·클리닉을 신청, 지금 13:00
  const RECORDED = new Date('2026-12-14T12:00:00+09:00');
  const visited = () =>
    target({
      status: 'completed',
      visitResult: 'visited',
      visitRecordedAt: RECORDED,
      refundedOptionIds: ['opt-parts'],
    });
  const pending = () =>
    request({
      status: 'pending',
      requestedAt: new Date('2026-12-14T12:30:00+09:00'),
      answerDueAt: new Date('2026-12-15T12:30:00+09:00'),
      answeredAt: null,
      rejectReason: null,
      items: [
        { optionId: 'opt-clinic', result: null },
        { optionId: 'opt-long', result: null },
      ],
    });
  const respond = (values: Partial<Parameters<typeof respondOptionRefund>[0]> = {}) =>
    respondOptionRefund({
      reservationId: RESERVATION,
      requestId: REQUEST,
      refundOptionIds: ['opt-clinic'],
      rejectReason: '  기장은 해 드렸어요 ',
      ...values,
    });
  const saved = () =>
    state.steps.filter((step) => ['answer', 'addRefund'].includes((step as string[])[0]));

  beforeEach(() => {
    state.target = visited();
    state.requests = [pending()];
  });

  it('예약 줄을 잠그고 옵션마다 답을 남기고, 돌려준 옵션 전부·금액과 이 신청의 환불을 넣은 뒤 바로 환불하고 거절을 알린다', async () => {
    expect(await respond()).toEqual(
      ok({
        refundAmount: 10_000,
        refundedOptionNames: ['클리닉'],
        rejectedOptionNames: ['기장 추가'],
      }),
    );
    expect(state.steps).toEqual([
      ['transaction'],
      ['readTarget', 'tx', { lock: true }],
      ['readRequests', 'tx'],
      ['readPayment', 'tx'],
      [
        'answer',
        'tx',
        {
          requestId: REQUEST,
          refundedOptionIds: ['opt-clinic'],
          rejectedOptionIds: ['opt-long'],
          rejectReason: '기장은 해 드렸어요',
          answeredBy: OWNER.userId,
          byAdmin: false,
          now: NOW,
        },
      ],
      [
        'addRefund',
        'tx',
        {
          reservationId: RESERVATION,
          orderId: 'order-1',
          requestId: REQUEST,
          // 방문 때 뺀 파츠에 클리닉을 더해 주문 순서로
          skippedOptionIds: ['opt-clinic', 'opt-parts'],
          skippedOptionsAmount: 13_000,
          refundAmount: 10_000,
          now: NOW,
        },
      ],
      ['runRefund', REQUEST, NOW],
    ]);
    // 이의제기 기한: 방문 처리(12:00) + 영업일 48시간보다 거절(13:00) + 영업일 48시간이 늦다
    expect(state.alerts).toEqual([
      [
        'rejected',
        {
          reservationId: RESERVATION,
          requestId: REQUEST,
          rejectedOptionNames: ['기장 추가'],
          partly: true,
          disputeDeadlineAt: new Date('2026-12-16T13:00:00+09:00'),
          byAdmin: false,
        },
      ],
    ]);
  });

  it('신청한 뒤 이미 돌려준 옵션은 고르지 않아도 돌려줌으로 남기고, 다시 돌려주지 않는다', async () => {
    // 신청한 클리닉이 이미 돌려준 옵션에 들어 있다
    state.target = target({ ...visited(), refundedOptionIds: ['opt-clinic', 'opt-parts'] });
    expect(await respond({ refundOptionIds: [] })).toEqual(
      ok({
        refundAmount: 0,
        refundedOptionNames: ['클리닉'],
        rejectedOptionNames: ['기장 추가'],
      }),
    );
    expect(state.steps).toContainEqual([
      'answer',
      'tx',
      expect.objectContaining({
        refundedOptionIds: ['opt-clinic'],
        rejectedOptionIds: ['opt-long'],
      }),
    ]);
    const names = () => state.steps.map((step) => (step as string[])[0]);
    expect(names()).not.toContain('addRefund');
    expect(names()).not.toContain('runRefund');

    // 나머지를 돌려주면 이미 돌려준 클리닉(10,000원)은 금액에 넣지 않고, 돌려준 옵션에도 한 번만 있다
    state.steps = [];
    expect(
      await respond({ refundOptionIds: ['opt-clinic', 'opt-long'], rejectReason: undefined }),
    ).toMatchObject({ ok: true, data: { refundAmount: 5_000 } });
    expect(state.steps).toContainEqual([
      'addRefund',
      'tx',
      expect.objectContaining({
        skippedOptionIds: ['opt-long', 'opt-clinic', 'opt-parts'],
        skippedOptionsAmount: 18_000,
        refundAmount: 5_000,
      }),
    ]);
  });

  it('모두 돌려주면 사유가 없어도 되고 거절 알림을 보내지 않는다. 금액은 아직 돌려주지 않은 결제액까지다', async () => {
    state.payment = {
      orderId: 'order-1',
      paidAmount: 12_000,
      refundedAmount: 3_000,
      refundInProgress: false,
    };
    expect(
      await respond({ refundOptionIds: ['opt-long', 'opt-clinic'], rejectReason: undefined }),
    ).toEqual(
      ok({
        refundAmount: 9_000,
        refundedOptionNames: ['기장 추가', '클리닉'],
        rejectedOptionNames: [],
      }),
    );
    expect(state.steps).toContainEqual([
      'answer',
      'tx',
      expect.objectContaining({ rejectedOptionIds: [], rejectReason: null }),
    ]);
    expect(state.alerts).toEqual([]);
  });

  it('모두 거절하면 환불을 넣지도 부르지도 않고 거절을 알린다(일부 아님)', async () => {
    expect(await respond({ refundOptionIds: [] })).toEqual(
      ok({
        refundAmount: 0,
        refundedOptionNames: [],
        rejectedOptionNames: ['기장 추가', '클리닉'],
      }),
    );
    expect(state.steps.map((step) => (step as string[])[0])).not.toContain('addRefund');
    expect(state.steps.map((step) => (step as string[])[0])).not.toContain('runRefund');
    expect(state.alerts).toEqual([['rejected', expect.objectContaining({ partly: false })]]);
  });

  it('돌려줄 돈이 없으면(쿠폰으로 다 냄) 돌려준 옵션만 더하고 환불은 부르지 않는다', async () => {
    state.payment = {
      orderId: 'order-1',
      paidAmount: 3_000,
      refundedAmount: 3_000,
      refundInProgress: false,
    };
    expect(await respond({ refundOptionIds: ['opt-long', 'opt-clinic'] })).toEqual(
      ok({
        refundAmount: 0,
        refundedOptionNames: ['기장 추가', '클리닉'],
        rejectedOptionNames: [],
      }),
    );
    expect(state.steps).toContainEqual([
      'addRefund',
      'tx',
      expect.objectContaining({ refundAmount: 0 }),
    ]);
    expect(state.steps.map((step) => (step as string[])[0])).not.toContain('runRefund');
  });

  it('로그인 확인의 실패를 그대로 주고, 남의 샵 예약·id 모양이 틀리면 RESERVATION_NOT_FOUND다', async () => {
    state.owner = fail('WRONG_MODE', '원장님 계정으로 로그인해 주세요');
    expect(await respond()).toEqual(state.owner);
    state.owner = ok(OWNER);
    expect((await respond({ reservationId: 'nope' })).ok).toBe(false);
    expect(await respond({ reservationId: 'nope' })).toMatchObject({
      error: { code: 'RESERVATION_NOT_FOUND' },
    });
    state.target = target({ ...visited(), shopId: 'shop-2' });
    expect(await respond()).toMatchObject({ error: { code: 'RESERVATION_NOT_FOUND' } });
    expect(saved()).toEqual([]);
  });

  it.each([
    ['이 예약의 신청이 아님', { requestId: '0a1b2c3d-4e5f-4a6b-8c7d-8e9f0a1b2c3d' }],
    ['신청 id 모양이 틀림', { requestId: 'req' }],
    ['신청하지 않은 옵션을 돌려줌', { refundOptionIds: ['opt-parts'] }],
    ['같은 옵션을 두 번', { refundOptionIds: ['opt-clinic', 'opt-clinic'] }],
    ['사유가 1,000자를 넘음', { rejectReason: 'ㄱ'.repeat(1001) }],
  ])('%s이면 INVALID_INPUT이고 답하지 않는다', async (_name, values) => {
    expect(await respond(values)).toMatchObject({ error: { code: 'INVALID_INPUT' } });
    expect(saved()).toEqual([]);
    expect(state.alerts).toEqual([]);
  });

  it('거절이 있는데 사유가 없거나 공백뿐이면 REASON_REQUIRED', async () => {
    expect(await respond({ rejectReason: undefined })).toMatchObject({
      error: { code: 'REASON_REQUIRED' },
    });
    expect(await respond({ rejectReason: '   ' })).toMatchObject({
      error: { code: 'REASON_REQUIRED' },
    });
    expect(saved()).toEqual([]);
  });

  it('방문 처리 전이면 VISIT_NOT_RECORDED, 이미 답했거나 답 기한이 지났으면 NOT_PENDING', async () => {
    state.target = target();
    expect(await respond()).toMatchObject({ error: { code: 'VISIT_NOT_RECORDED' } });
    state.target = visited();
    state.requests = [request()];
    expect(await respond()).toMatchObject({ error: { code: 'NOT_PENDING' } });
    state.requests = [pending()];
    state.now = new Date('2026-12-15T12:30:00+09:00');
    expect(await respond()).toMatchObject({ error: { code: 'NOT_PENDING' } });
    expect(saved()).toEqual([]);
  });

  it('이 주문에 진행 중인 환불이 있으면 REFUND_IN_PROGRESS이고 답하지 않는다', async () => {
    state.payment = {
      orderId: 'order-1',
      paidAmount: 58_000,
      refundedAmount: 0,
      refundInProgress: true,
    };
    expect(await respond()).toMatchObject({ error: { code: 'REFUND_IN_PROGRESS' } });
    expect(saved()).toEqual([]);
  });

  it('답하면 같은 트랜잭션에서 샵 작업 기록을 한 줄 남긴다. 옵션 이름과 거절 사유는 남기지 않는다(MEMBER-18)', async () => {
    await respond();
    expect(state.recorded).toEqual([
      {
        tx: 'tx',
        actor: OWNER,
        entries: [
          {
            action: 'reservation.option_refund',
            targetId: RESERVATION,
            detail: {
              requestId: REQUEST,
              refundOptionIds: ['opt-clinic'],
              rejectedOptionCount: 1,
              refundAmount: 10_000,
            },
          },
        ],
      },
    ]);
  });

  it('샵 작업 기록을 남기지 못하면 성공으로 끝내지 않고, 환불도 알림도 하지 않는다(MEMBER-18)', async () => {
    state.recordError = new Error('기록 실패');
    await expect(respond()).rejects.toThrow('기록 실패');
    expect(state.steps.map((step) => (step as string[])[0])).not.toContain('runRefund');
    expect(state.alerts).toEqual([]);
  });

  it('그 사이 신청이 넘어가 답이 남지 않으면 NOT_PENDING이고 환불을 넣지 않는다. 작업 기록도 남기지 않는다', async () => {
    state.answered = false;
    expect(await respond()).toMatchObject({ error: { code: 'NOT_PENDING' } });
    expect(state.recorded).toEqual([]);
    expect(state.steps.map((step) => (step as string[])[0])).not.toContain('addRefund');
    expect(state.alerts).toEqual([]);
  });
});

describe('서비스 점검 (A-117, OPS-22)', () => {
  const respond = (values: Partial<Parameters<typeof respondOptionRefund>[0]> = {}) =>
    respondOptionRefund({
      reservationId: RESERVATION,
      requestId: REQUEST,
      refundOptionIds: ['opt-clinic'],
      rejectReason: '기장은 해 드렸어요',
      ...values,
    });
  const names = () => state.steps.map((step) => (step as string[])[0]);

  beforeEach(() => {
    state.target = target({
      status: 'completed',
      visitResult: 'visited',
      visitRecordedAt: new Date('2026-12-14T12:00:00+09:00'),
    });
    state.requests = [
      request({
        status: 'pending',
        answerDueAt: new Date('2026-12-15T11:00:00+09:00'),
        answeredAt: null,
        rejectReason: null,
        items: [
          { optionId: 'opt-clinic', result: null },
          { optionId: 'opt-long', result: null },
        ],
      }),
    ];
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each(['payments_only', 'full'])(
    '%s이면 하나라도 돌려주는 답은 남기지 않고 신청은 그대로다',
    async (mode) => {
      vi.stubEnv('MAINTENANCE_MODE', mode);
      expect(await respond()).toMatchObject({ ok: false, error: { code: 'MAINTENANCE' } });
      expect(state.steps).toEqual([]);
      expect(state.alerts).toEqual([]);
    },
  );

  it('돈이 움직이지 않는 모두 거절과 손님의 신청은 점검 중에도 받는다', async () => {
    vi.stubEnv('MAINTENANCE_MODE', 'payments_only');
    expect(await respond({ refundOptionIds: [] })).toMatchObject({
      ok: true,
      data: { refundAmount: 0, refundedOptionNames: [] },
    });
    expect(names()).toContain('answer');
    expect(names()).not.toContain('runRefund');

    state.requests = [];
    state.target = target();
    expect(
      await requestOptionRefund({ reservationId: RESERVATION, optionIds: ['opt-clinic'] }),
    ).toMatchObject({ ok: true });
  });
});
