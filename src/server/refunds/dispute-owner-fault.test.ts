// 이의제기 결론 [원장님 사정 취소로 바꿈] 서버 함수(A-104). 운영자만·메모 필수·막는 이유와 문구·미리보기 금액과,
// 시작 저장에 넘기는 값·환불 진행 결과별 실패 코드·이어서 하기·서비스 점검을 본다.
// 로그인·DB·시각·저장·환불 진행은 가짜로 바꾼다. 막는 규칙은 owner-fault-rules.test.ts, 실제 DB와 환불·쿠폰·패널티·알림은
// tests/flows/dispute-owner-fault.db.test.ts가 본다.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fail, ok } from '@/lib/result';
import { DISPUTE_CONTENT_LIMIT } from '@/server/policy/dispute';

import type { OwnerFaultChange } from './dispute-owner-fault-store';
import type { RequestedCancel } from './refund-store';

const DISPUTE = '5d6e7f80-9a1b-4c2d-8e3f-405162738495';
const START = new Date('2026-11-01T06:00:00.000Z');
const NOW = new Date('2026-11-02T06:00:00.000Z');

const state = vi.hoisted(() => ({
  auth: null as unknown,
  change: null as unknown,
  started: null as unknown,
  startError: null as Error | null,
  outcome: null as unknown,
  runError: null as Error | null,
  steps: [] as unknown[],
}));

vi.mock('@/lib/request-time', () => ({ getRequestNow: async () => NOW }));
vi.mock('@/server/auth', () => ({ requireAdmin: async () => state.auth }));
vi.mock('@/db', () => ({ getDb: () => 'db' }));
// 점검이 없는 평소 상태(A-117). 점검 중은 아래 '서비스 점검' 테스트가 비상 스위치로 켠다
vi.mock('@/server/maintenance/store', () => ({ readOpenMaintenance: async () => null }));
vi.mock('./dispute-owner-fault-store', () => ({
  readOwnerFaultChange: async (_db: unknown, disputeId: string) => {
    state.steps.push(['read', disputeId]);
    return state.change;
  },
  startOwnerFaultChange: async (_db: unknown, input: unknown) => {
    state.steps.push(['start', input]);
    if (state.startError) throw state.startError;
    return state.started;
  },
}));
vi.mock('./cancel-flow', () => ({
  runCancelRefund: async (_db: unknown, input: unknown) => {
    state.steps.push(['run', input]);
    if (state.runError) throw state.runError;
    return state.outcome;
  },
}));

const { changeToOwnerFault, previewOwnerFaultChange } = await import('./dispute-owner-fault');

/** 결제 52,000원(쿠폰 3,000원) 중 하지 않은 옵션 10,000원을 이미 돌려준, 방문으로 처리된 예약 */
const CHANGE: OwnerFaultChange = {
  disputeId: DISPUTE,
  target: {
    voidInProgress: false,
    reservationId: 'reservation-1',
    orderId: 'order-1',
    slotId: 'slot-1',
    paymentId: 'toori-1',
    status: 'completed',
    paidAmount: 52_000,
    refundedAmount: 10_000,
    bookingAmount: 45_000,
    couponAmount: 3_000,
    startAt: START,
    bookedAt: new Date('2026-10-31T01:00:00.000Z'),
    requested: null,
  },
  state: {
    disputeStatus: 'open',
    status: 'completed',
    cancelActor: null,
    voidedAt: null,
    settlementBundled: false,
    otherRefundInProgress: false,
  },
};
const REQUESTED: RequestedCancel = {
  reason: 'owner_fault',
  band: null,
  penaltyRate: 0,
  refundAmount: 42_000,
  penaltyAmount: 0,
  requestedAt: NOW,
};
const inProgress = (extra: Partial<OwnerFaultChange['state']> = {}): OwnerFaultChange => ({
  ...CHANGE,
  target: { ...CHANGE.target, requested: REQUESTED },
  state: { ...CHANGE.state, ...extra },
});
const blocked = (extra: Partial<OwnerFaultChange['state']>): OwnerFaultChange => ({
  ...CHANGE,
  state: { ...CHANGE.state, ...extra },
});

const MEMO = '  11/1 샵이 닫혀 있었던 것을 원장님이 확인  ';
const change = (extra: Record<string, unknown> = {}) =>
  changeToOwnerFault({ disputeId: DISPUTE, memo: MEMO, ...extra } as never);
const names = () => state.steps.map((step) => (step as unknown[])[0]);
const codeOf = (result: { ok: boolean; error?: { code: string } }) => result.error?.code ?? 'ok';

beforeEach(() => {
  state.auth = ok({ userId: 'admin-user' });
  state.change = CHANGE;
  state.started = REQUESTED;
  state.startError = null;
  state.outcome = ok({
    reservationId: 'reservation-1',
    refundAmount: 42_000,
    cancelledAt: NOW.toISOString(),
  });
  state.runError = null;
  state.steps = [];
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('previewOwnerFaultChange', () => {
  it('결제액, 이미 돌려준 금액, 이번에 돌려줄 금액, 돌려줄 쿠폰, 보상 쿠폰과 패널티를 보여준다', async () => {
    expect(await previewOwnerFaultChange(DISPUTE)).toEqual(
      ok({
        disputeId: DISPUTE,
        reservationId: 'reservation-1',
        changeable: true,
        blockReason: null,
        inProgress: false,
        paidAmount: 52_000,
        refundedAmount: 10_000,
        refundAmount: 42_000,
        usedCouponAmount: 3_000,
        compensationCouponAmount: 3_000,
        penaltyAmount: 5_000,
      }),
    );
  });

  it('바꿀 수 없으면 그 이유를 준다', async () => {
    state.change = blocked({ status: 'cancelled', cancelActor: 'customer' });
    expect(await previewOwnerFaultChange(DISPUTE)).toMatchObject({
      ok: true,
      data: { changeable: false, blockReason: 'CUSTOMER_CANCELLED', inProgress: false },
    });
  });

  it('진행 중이면 이어서 할 수 있고, 그 사이 정산에 묶였어도 막지 않는다', async () => {
    state.change = inProgress({ settlementBundled: true });
    expect(await previewOwnerFaultChange(DISPUTE)).toMatchObject({
      ok: true,
      data: { changeable: true, blockReason: null, inProgress: true, refundAmount: 42_000 },
    });
  });

  it('운영자가 아니면 그 실패, 모양이 틀린 id·없는 이의제기는 DISPUTE_NOT_FOUND', async () => {
    state.change = null;
    expect(codeOf(await previewOwnerFaultChange(DISPUTE))).toBe('DISPUTE_NOT_FOUND');
    state.steps = [];
    expect(codeOf(await previewOwnerFaultChange('not-a-uuid'))).toBe('DISPUTE_NOT_FOUND');
    state.auth = fail('FORBIDDEN', '권한이 없어요');
    expect(await previewOwnerFaultChange(DISPUTE)).toEqual(fail('FORBIDDEN', '권한이 없어요'));
    expect(state.steps).toEqual([]);
  });
});

describe('changeToOwnerFault', () => {
  it('앞뒤 공백을 뺀 메모와 운영자로 시작을 저장하고, 남은 금액을 원장님 사정 취소로 환불한다', async () => {
    expect(await change()).toEqual(
      ok({ disputeId: DISPUTE, reservationId: 'reservation-1', refundAmount: 42_000 }),
    );
    expect(state.steps).toEqual([
      ['read', DISPUTE],
      [
        'start',
        {
          disputeId: DISPUTE,
          reservationId: 'reservation-1',
          memo: '11/1 샵이 닫혀 있었던 것을 원장님이 확인',
          adminId: 'admin-user',
          now: NOW,
        },
      ],
      [
        'run',
        {
          // 진행 중 기록은 시작하면서 이미 남겼다. 환불 진행이 다시 남기지 않게 requested를 넣는다
          target: { ...CHANGE.target, requested: REQUESTED },
          requested: REQUESTED,
          now: NOW,
          pgReason: '원장님 사정 취소',
        },
      ],
    ]);
  });

  it('운영자가 아니면 아무것도 하지 않는다', async () => {
    state.auth = fail('FORBIDDEN', '권한이 없어요');
    expect(await change()).toEqual(fail('FORBIDDEN', '권한이 없어요'));
    expect(state.steps).toEqual([]);
  });

  it('메모가 비었거나 너무 길면 시작하지 않는다', async () => {
    for (const memo of ['', '   ', undefined, 3]) {
      expect(codeOf(await change({ memo }))).toBe('MEMO_REQUIRED');
    }
    expect(codeOf(await change({ memo: '가'.repeat(DISPUTE_CONTENT_LIMIT + 1) }))).toBe(
      'DISPUTE_CONTENT_TOO_LONG',
    );
    expect(new Set(names())).toEqual(new Set(['read']));
  });

  it('모양이 틀린 id와 없는 이의제기는 DISPUTE_NOT_FOUND', async () => {
    expect(codeOf(await change({ disputeId: 'x' }))).toBe('DISPUTE_NOT_FOUND');
    expect(codeOf(await changeToOwnerFault(undefined as never))).toBe('DISPUTE_NOT_FOUND');
    expect(state.steps).toEqual([]);
    state.change = null;
    expect(codeOf(await change())).toBe('DISPUTE_NOT_FOUND');
    expect(names()).toEqual(['read']);
  });

  it.each([
    [{ disputeStatus: 'resolved' }, '이미 결론을 기록한 이의제기예요'],
    [
      { status: 'cancelled', cancelActor: 'customer' },
      '손님이 취소한 예약은 바꿀 수 없어요. 원장님이 전액 환불에 동의하면 예약 무효로 처리해 주세요',
    ],
    [{ status: 'cancelled', cancelActor: 'agreed' }, '이미 취소된 예약은 바꿀 수 없어요'],
    [{ voidedAt: NOW }, '이미 무효로 처리한 예약이에요'],
    [{ settlementBundled: true }, '이미 정산에 묶인 예약이라 바꿀 수 없어요'],
    [
      { otherRefundInProgress: true },
      '진행 중인 환불이 있어요. 환불이 끝난 뒤에 다시 시도해 주세요',
    ],
  ] as const)(
    '바꿀 수 없는 예약(%o)이면 이유를 알려 주고 시작하지 않는다',
    async (extra, message) => {
      state.change = blocked(extra);
      expect(await change()).toMatchObject({ ok: false, error: { message } });
      expect(names()).toEqual(['read']);
    },
  );

  it('시작하는 사이에 바뀌었으면(다른 창이 먼저 누름 등) 그 이유를 주고 환불하지 않는다', async () => {
    state.started = 'REFUND_IN_PROGRESS';
    expect(codeOf(await change())).toBe('REFUND_IN_PROGRESS');
    expect(names()).toEqual(['read', 'start']);
  });

  it('시작을 저장하지 못하면 환불하지 않고 REFUND_FAILED', async () => {
    state.startError = new Error('연결 끊김');
    expect(codeOf(await change())).toBe('REFUND_FAILED');
    expect(names()).toEqual(['read', 'start']);
  });

  it('진행 중이면 다시 시작하지 않고 저장한 금액으로 이어서 한다. 그 사이 정산에 묶였어도 같다', async () => {
    state.change = inProgress({ settlementBundled: true });
    expect(codeOf(await change())).toBe('ok');
    expect(names()).toEqual(['read', 'run']);
    expect(state.steps[1]).toMatchObject(['run', { requested: REQUESTED }]);
  });

  it('이어서 할 때는 메모를 묻지 않는다(결론에는 시작할 때 적은 메모가 남는다)', async () => {
    state.change = inProgress();
    expect(codeOf(await change({ memo: '' }))).toBe('ok');
    expect(names()).toEqual(['read', 'run']);
  });

  it.each([
    ['REFUND_FAILED', 'REFUND_FAILED'],
    ['CANCEL_FINISHING', 'CHANGE_FINISHING'],
    ['ALREADY_CANCELLED', 'ALREADY_RESOLVED'],
  ])('환불 진행이 %s로 끝나면 %s', async (from, to) => {
    state.outcome = fail(from, '문구');
    expect(codeOf(await change())).toBe(to);
  });

  it('환불 진행이 중간에 멈추면 정리 작업이 마무리한다고 알린다', async () => {
    state.runError = new Error('연결 끊김');
    expect(codeOf(await change())).toBe('CHANGE_FINISHING');
  });
});

describe('서비스 점검(A-117)', () => {
  const nothingLeft: OwnerFaultChange = {
    ...CHANGE,
    target: { ...CHANGE.target, refundedAmount: 52_000 },
  };

  it('결제만 멈춤이면 돌려줄 돈이 있을 때만 막는다', async () => {
    vi.stubEnv('MAINTENANCE_MODE', 'payments_only');
    expect(codeOf(await change())).toBe('MAINTENANCE');
    expect(names()).toEqual(['read']);
    state.change = nothingLeft;
    expect(codeOf(await change())).toBe('ok');
  });

  it('전체 점검이면 돌려줄 돈이 없어도 막는다', async () => {
    vi.stubEnv('MAINTENANCE_MODE', 'full');
    state.change = nothingLeft;
    expect(codeOf(await change())).toBe('MAINTENANCE');
    expect(names()).toEqual(['read']);
  });
});
