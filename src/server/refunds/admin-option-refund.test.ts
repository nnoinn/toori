// 운영자 확인으로 넘어온 옵션 환불 신청에 대신 답하기(S-111 ③ 4번, #825). 운영자 확인·입력·사유, 막는 이유,
// 원장님 답과 같은 저장(옵션마다 결과·이미 돌려준 옵션을 뺀 금액), 같은 트랜잭션의 처리 기록, 저장 뒤 환불과 손님·원장님 알림을 본다.
// 로그인·DB·시각은 가짜로 바꿔서 DB 없이 돈다. 실제 저장은 option-refund-request-store.db.test.ts가, 규칙은 option-refund-request-rules.test.ts가 본다.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fail, ok } from '@/lib/result';

import type {
  OptionRefundRequestRow,
  OptionRefundRequestTargetRow,
} from './option-refund-request-store';

const RESERVATION = '5d6e7f80-9a1b-4c2d-8e3f-405162738495';
const REQUEST = '7a8b9c0d-1e2f-4a3b-8c4d-5e6f7a8b9c0d';
/** 12/14(월) 12:00 방문 완료, 12:30 신청, 12/15(화) 12:35 넘어옴, 지금 12/15 15:00 */
const RECORDED = new Date('2026-12-14T12:00:00+09:00');
const DUE = new Date('2026-12-15T12:30:00+09:00');
const ESCALATED = new Date('2026-12-15T12:35:00+09:00');
const NOW = new Date('2026-12-15T15:00:00+09:00');

const state = vi.hoisted(() => ({
  admin: null as unknown,
  now: new Date(),
  target: null as OptionRefundRequestTargetRow | null,
  requests: [] as OptionRefundRequestRow[],
  payment: null as unknown,
  answered: true,
  steps: [] as unknown[],
  alerts: [] as unknown[],
}));

vi.mock('@/lib/request-time', () => ({ getRequestNow: async () => state.now }));
vi.mock('@/server/auth', () => ({ requireAdmin: async () => state.admin }));
vi.mock('@/db', () => ({
  getDb: () => ({
    transaction: async (run: (tx: string) => unknown) => {
      state.steps.push(['transaction']);
      const result = await run('tx');
      state.steps.push(['commit']);
      return result;
    },
  }),
}));
// 점검이 없는 평소 상태(A-117). 점검 중은 아래 '서비스 점검' 테스트가 비상 스위치로 켠다
vi.mock('@/server/maintenance/store', () => ({ readOpenMaintenance: async () => null }));
vi.mock('@/server/admin/action-store', () => ({
  recordAdminAction: async (tx: unknown, row: unknown) => {
    state.steps.push(['action', tx, row]);
  },
}));
vi.mock('@/server/notifications/alerts', () => ({
  notifyOptionRefundRejected: (_db: unknown, input: unknown) =>
    state.alerts.push(['rejected', input]),
  notifyOptionRefundAnsweredByAdmin: (_db: unknown, input: unknown) =>
    state.alerts.push(['owner', input]),
}));
vi.mock('./option-refund-flow', () => ({
  runOptionRequestRefund: async (_db: unknown, requestId: string, now: Date) => {
    state.steps.push(['runRefund', requestId, now]);
    return { state: 'finished', refundAmount: 0 };
  },
}));
vi.mock('./option-refund-request-store', () => ({
  readOptionRefundRequestTarget: async (db: unknown, id: string, options?: unknown) => {
    state.steps.push(['readTarget', db, options]);
    return state.target && state.target.reservationId === id ? state.target : null;
  },
  readOptionRefundRequests: async (db: unknown) => {
    state.steps.push(['readRequests', db]);
    return state.requests;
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

const { answerOptionRefundAsAdmin } = await import('./admin-option-refund');

function target(values: Partial<OptionRefundRequestTargetRow> = {}): OptionRefundRequestTargetRow {
  return {
    reservationId: RESERVATION,
    customerId: 'customer-1',
    shopId: 'shop-1',
    designerId: null,
    status: 'completed',
    visitResult: 'visited',
    startAt: new Date('2026-12-14T10:00:00+09:00'),
    visitRecordedAt: RECORDED,
    cancelledAt: null,
    voidedAt: null,
    orderOptions: [
      { id: 'opt-long', name: '기장 추가', amount: 5_000 },
      { id: 'opt-clinic', name: '클리닉', amount: 10_000 },
      { id: 'opt-parts', name: '파츠', amount: 3_000 },
    ],
    refundedOptionIds: ['opt-parts'],
    ...values,
  };
}

function request(values: Partial<OptionRefundRequestRow> = {}): OptionRefundRequestRow {
  return {
    id: REQUEST,
    status: 'admin_review',
    requestedAt: new Date('2026-12-14T12:30:00+09:00'),
    answerDueAt: DUE,
    escalatedAt: ESCALATED,
    answeredAt: null,
    answeredByAdmin: false,
    rejectReason: null,
    items: [
      { optionId: 'opt-clinic', result: null },
      { optionId: 'opt-long', result: null },
    ],
    ...values,
  };
}

const answer = (values: Partial<Parameters<typeof answerOptionRefundAsAdmin>[0]> = {}) =>
  answerOptionRefundAsAdmin({
    reservationId: RESERVATION,
    requestId: REQUEST,
    refundOptionIds: ['opt-clinic'],
    rejectReason: ' 기장 추가는 사진으로 확인했어요 ',
    reason: ' 원장님과 통화함 ',
    ...values,
  });
const steps = () => state.steps.map((step) => (step as string[])[0]);
/** 답·환불·기록이 하나도 남지 않고 알림도 가지 않았는지 */
function expectNothingSaved() {
  expect(steps()).not.toContain('answer');
  expectNothingAfterAnswer();
}
function expectNothingAfterAnswer() {
  for (const step of ['addRefund', 'action', 'runRefund']) expect(steps()).not.toContain(step);
  expect(state.alerts).toEqual([]);
}

beforeEach(() => {
  state.admin = ok({ userId: 'admin-1' });
  state.now = NOW;
  state.target = target();
  state.requests = [request()];
  state.payment = {
    orderId: 'order-1',
    paidAmount: 58_000,
    refundedAmount: 3_000,
    refundInProgress: false,
  };
  state.answered = true;
  state.steps = [];
  state.alerts = [];
});

describe('answerOptionRefundAsAdmin', () => {
  it('운영자가 아니면 그 실패를 그대로 주고 아무것도 읽지 않는다', async () => {
    state.admin = fail('NOT_ADMIN', '운영자만 할 수 있어요');
    expect(await answer()).toEqual(state.admin);
    expect(state.steps).toEqual([]);
  });

  it('예약 줄을 잠그고 원장님 답과 같은 저장을 운영자 답으로 하고, 같은 트랜잭션에 처리 기록을 남긴 뒤 환불하고 손님·원장님에게 알린다', async () => {
    expect(await answer()).toEqual(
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
          rejectReason: '기장 추가는 사진으로 확인했어요',
          answeredBy: 'admin-1',
          byAdmin: true,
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
          skippedOptionIds: ['opt-clinic', 'opt-parts'],
          skippedOptionsAmount: 13_000,
          refundAmount: 10_000,
          now: NOW,
        },
      ],
      [
        'action',
        'tx',
        {
          adminId: 'admin-1',
          action: 'option_refund.answer',
          targetType: 'reservation',
          targetId: RESERVATION,
          memo: '돌려줌 클리닉 · 거절 기장 추가: 원장님과 통화함',
        },
      ],
      ['commit'],
      ['runRefund', REQUEST, NOW],
    ]);
    expect(state.alerts).toEqual([
      [
        'rejected',
        {
          reservationId: RESERVATION,
          requestId: REQUEST,
          rejectedOptionNames: ['기장 추가'],
          partly: true,
          // 거절한 때(12/15 화 15:00)부터 영업일 48시간
          disputeDeadlineAt: new Date('2026-12-17T15:00:00+09:00'),
          byAdmin: true,
        },
      ],
      [
        'owner',
        {
          reservationId: RESERVATION,
          requestId: REQUEST,
          refundedOptionNames: ['클리닉'],
          rejectedOptionNames: ['기장 추가'],
        },
      ],
    ]);
  });

  it('모두 돌려주면 거절 사유가 없어도 되고 손님 거절 알림 없이 원장님에게만 알린다', async () => {
    expect(
      await answer({ refundOptionIds: ['opt-long', 'opt-clinic'], rejectReason: undefined }),
    ).toMatchObject({ ok: true, data: { refundAmount: 15_000, rejectedOptionNames: [] } });
    expect(state.steps).toContainEqual([
      'action',
      'tx',
      expect.objectContaining({ memo: '돌려줌 기장 추가, 클리닉: 원장님과 통화함' }),
    ]);
    expect(state.alerts.map((alert) => (alert as string[])[0])).toEqual(['owner']);
  });

  it('신청한 뒤 이미 돌려준 옵션은 돌려줌으로 남기고 다시 환불하지 않는다', async () => {
    state.target = target({ refundedOptionIds: ['opt-clinic', 'opt-parts'] });
    expect(await answer({ refundOptionIds: [] })).toEqual(
      ok({
        refundAmount: 0,
        refundedOptionNames: ['클리닉'],
        rejectedOptionNames: ['기장 추가'],
      }),
    );
    expect(steps()).not.toContain('addRefund');
    expect(steps()).not.toContain('runRefund');
  });

  it('넘기는 작업이 돌기 전이라도 답 기한이 되었으면 답하고, 기한 전이면 OWNER_TURN', async () => {
    const pending = request({ status: 'pending', escalatedAt: null });
    state.requests = [pending];
    state.now = new Date(DUE.getTime() - 1);
    expect(await answer()).toMatchObject({ error: { code: 'OWNER_TURN' } });
    expectNothingSaved();
    state.now = DUE;
    expect((await answer()).ok).toBe(true);
  });

  it('노쇼로 처리된 예약은 돌려줄 옵션이 있으면 NO_SHOW, 모두 거절은 된다', async () => {
    state.target = target({ visitResult: 'no_show', refundedOptionIds: [] });
    expect(await answer()).toMatchObject({ error: { code: 'NO_SHOW' } });
    expectNothingSaved();
    expect(await answer({ refundOptionIds: [] })).toMatchObject({
      ok: true,
      data: { refundAmount: 0, rejectedOptionNames: ['기장 추가', '클리닉'] },
    });
    expect(state.steps).toContainEqual([
      'action',
      'tx',
      expect.objectContaining({ memo: '거절 기장 추가, 클리닉: 원장님과 통화함' }),
    ]);
  });

  it('방문 처리 전이면 VISIT_NOT_RECORDED, 이미 답했거나 닫혔거나 취소·무효된 예약이면 NOT_OPEN', async () => {
    state.target = target({ status: 'confirmed', visitResult: null, visitRecordedAt: null });
    expect(await answer()).toMatchObject({ error: { code: 'VISIT_NOT_RECORDED' } });
    state.target = target({ voidedAt: NOW });
    expect(await answer()).toMatchObject({ error: { code: 'NOT_OPEN' } });
    state.target = target();
    for (const status of ['answered', 'closed'] as const) {
      state.requests = [request({ status })];
      expect(await answer()).toMatchObject({ error: { code: 'NOT_OPEN' } });
    }
    expectNothingSaved();
  });

  it.each([
    ['예약 id 모양이 틀림', { reservationId: 'nope' }, 'RESERVATION_NOT_FOUND'],
    [
      '없는 예약',
      { reservationId: '0a1b2c3d-4e5f-4a6b-8c7d-8e9f0a1b2c3d' },
      'RESERVATION_NOT_FOUND',
    ],
    [
      '이 예약의 신청이 아님',
      { requestId: '0a1b2c3d-4e5f-4a6b-8c7d-8e9f0a1b2c3d' },
      'INVALID_INPUT',
    ],
    ['신청하지 않은 옵션을 돌려줌', { refundOptionIds: ['opt-parts'] }, 'INVALID_INPUT'],
    ['거절 사유가 1,000자를 넘음', { rejectReason: 'ㄱ'.repeat(1001) }, 'INVALID_INPUT'],
    ['거절 사유가 공백뿐', { rejectReason: '  ' }, 'REJECT_REASON_REQUIRED'],
    ['처리 사유가 공백뿐', { reason: '  ' }, 'REASON_REQUIRED'],
    ['처리 사유가 너무 김', { reason: 'ㄱ'.repeat(5000) }, 'REASON_TOO_LONG'],
  ])('%s이면 %o → %s이고 답하지 않는다', async (_name, values, code) => {
    expect(await answer(values)).toMatchObject({ ok: false, error: { code } });
    expectNothingSaved();
  });

  it('진행 중인 환불이 있으면 REFUND_IN_PROGRESS, 그 사이 다른 운영자가 답했으면 NOT_OPEN이고 기록하지 않는다', async () => {
    state.answered = false;
    expect(await answer()).toMatchObject({ error: { code: 'NOT_OPEN' } });
    expectNothingAfterAnswer();
    state.payment = { ...(state.payment as object), refundInProgress: true };
    state.steps = [];
    expect(await answer()).toMatchObject({ error: { code: 'REFUND_IN_PROGRESS' } });
    expectNothingSaved();
  });
});

describe('서비스 점검 (A-117, OPS-22)', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each(['payments_only', 'full'])(
    '%s이면 하나라도 돌려주는 답은 남기지 않고, 모두 거절하는 답은 받는다',
    async (mode) => {
      vi.stubEnv('MAINTENANCE_MODE', mode);
      expect(await answer()).toMatchObject({ ok: false, error: { code: 'MAINTENANCE' } });
      expect(state.steps).toEqual([]);
      expect(state.alerts).toEqual([]);

      expect(await answer({ refundOptionIds: [] })).toMatchObject({
        ok: true,
        data: { refundAmount: 0, refundedOptionNames: [] },
      });
      expect(steps()).toContain('answer');
      expect(steps()).not.toContain('runRefund');
    },
  );
});
