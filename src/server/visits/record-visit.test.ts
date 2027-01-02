// 방문·노쇼 처리(recordVisit). 원장님 로그인·입력 확인과 저장에 넘기는 값을 본다.
// 로그인·DB·시각은 가짜로 바꿔서 DB 없이 돈다. 실제 저장(예약·매물 바꾸기, 남의 샵, 두 번 처리)은 visit-store.db.test.ts가 본다.
// 뺀 옵션(S-111 ②)은 모양 확인과, 저장이 성공했을 때만 바로 환불을 부르는지 본다(환불 자체는 option-refund-flow.test.ts).
// 옵션 환불 신청(S-111 ③)은 거절 사유를 저장에 넘기는지와 저장이 답한 결과대로 손님에게 알리는지 본다(답 자체는 visit-store.db.test.ts).

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fail, ok } from '@/lib/result';

import { VISIT_ERRORS } from './errors';

const RESERVATION = '5d6e7f80-9a1b-4c2d-8e3f-405162738495';
const NOW = new Date('2026-11-01T03:00:00.000Z');

/** 자기 예약을 처리하는 디자이너 계정(S-415). 그 디자이너 예약인지는 저장(visit-store)이 본다 */
const MEMBER = {
  userId: 'user-1',
  ownerId: 'owner-1',
  shopId: 'shop-1',
  role: 'designer',
  designerId: 'designer-1',
};

const state = vi.hoisted(() => ({
  auth: null as unknown,
  stored: null as unknown,
  calls: [] as { tx: unknown; input: unknown }[],
  noShowAlerts: [] as string[],
  optionRefunds: [] as unknown[],
  requestAlerts: [] as unknown[],
  recorded: [] as unknown[],
  recordError: null as unknown,
}));

vi.mock('@/server/notifications/alerts', () => ({
  notifyNoShow: (_db: unknown, reservationId: string) => {
    state.noShowAlerts.push(reservationId);
  },
  notifyOptionRefundEscalated: (_db: unknown, input: unknown) => {
    state.requestAlerts.push(['escalated', input]);
  },
  notifyOptionRefundRejected: (_db: unknown, input: unknown) => {
    state.requestAlerts.push(['rejected', input]);
  },
}));

vi.mock('@/server/refunds/option-refund-flow', () => ({
  runOptionSkippedRefund: async (db: unknown, reservationId: string, now: Date) => {
    state.optionRefunds.push({ db, reservationId, now });
    return { state: 'finished', refundAmount: 5_000 };
  },
}));
vi.mock('@/lib/request-time', () => ({ getRequestNow: async () => NOW }));
vi.mock('@/server/auth', () => ({ requireMember: async () => state.auth }));
const fakeDb = vi.hoisted(() => ({
  transaction: (run: (tx: unknown) => unknown) => run('tx'),
}));
vi.mock('@/db', () => ({ getDb: () => fakeDb }));
// 점검이 없는 평소 상태(A-117). 점검 중은 아래 '서비스 점검' 테스트가 비상 스위치로 켠다
vi.mock('@/server/maintenance/store', () => ({ readOpenMaintenance: async () => null }));
// 샵 작업 기록(S-415 MEMBER-18). 저장과 같은 트랜잭션에서 누가 무엇을 했다고 넘기는지만 본다(실제 저장은 shop-actions의 DB 테스트)
vi.mock('@/server/shop-actions', () => ({
  recordShopActions: async (tx: unknown, actor: unknown, entries: unknown) => {
    if (state.recordError) throw state.recordError;
    state.recorded.push({ tx, actor, entries });
  },
}));
vi.mock('./visit-store', () => ({
  recordVisitInTx: async (tx: unknown, input: unknown) => {
    state.calls.push({ tx, input });
    return state.stored;
  },
}));

const { recordVisit } = await import('./record-visit');

beforeEach(() => {
  state.auth = ok(MEMBER);
  state.stored = ok({
    reservationId: RESERVATION,
    visitResult: 'no_show',
    recordedAt: NOW.toISOString(),
  });
  state.calls = [];
  state.noShowAlerts = [];
  state.optionRefunds = [];
  state.requestAlerts = [];
  state.recorded = [];
  state.recordError = null;
});

describe('recordVisit', () => {
  it('내 샵·로그인한 원장님·서버 시각으로 트랜잭션 안에서 저장하고 그 결과를 돌려준다', async () => {
    const result = await recordVisit({ reservationId: RESERVATION, result: 'no_show' });

    expect(result).toEqual(state.stored);
    expect(state.calls).toEqual([
      {
        tx: 'tx',
        input: {
          shopId: 'shop-1',
          member: MEMBER,
          reservationId: RESERVATION,
          result: 'no_show',
          recordedBy: 'user-1',
          now: NOW,
          skippedOptionIds: [],
          // 원장님 방문 완료 창이라 답을 기다리는 옵션 환불 신청에 같이 답한다(거절 사유 없음)
          optionRefund: { answeredBy: 'user-1', rejectReason: null, byAdmin: false },
        },
      },
    ]);
    expect(state.requestAlerts).toEqual([]);
    // 노쇼로 처리했으면 고객에게 알린다(reservation.no_show)
    expect(state.noShowAlerts).toEqual([RESERVATION]);
    // 뺀 옵션이 없으면 환불을 부르지 않는다
    expect(state.optionRefunds).toEqual([]);
  });

  it('방문 완료도 그대로 넘긴다', async () => {
    await recordVisit({ reservationId: RESERVATION, result: 'visited' });
    expect(state.calls[0].input).toMatchObject({ result: 'visited' });
    expect(state.noShowAlerts).toEqual([]);
  });

  it('원장님 로그인이 아니면 그 실패를 그대로 돌려주고 저장하지 않는다', async () => {
    state.auth = fail('WRONG_MODE', '원장님 계정으로 로그인해 주세요');
    expect(await recordVisit({ reservationId: RESERVATION, result: 'visited' })).toEqual(
      state.auth,
    );
    expect(state.calls).toEqual([]);
  });

  it('예약 번호 모양이 틀리면 RESERVATION_NOT_FOUND, 저장하지 않는다', async () => {
    expect(await recordVisit({ reservationId: 'not-a-uuid', result: 'visited' })).toEqual(
      fail('RESERVATION_NOT_FOUND', VISIT_ERRORS.RESERVATION_NOT_FOUND),
    );
    expect(state.calls).toEqual([]);
  });

  it('결과가 방문 완료·노쇼가 아니면 INVALID_INPUT, 저장하지 않는다', async () => {
    const result = await recordVisit({
      reservationId: RESERVATION,
      result: 'late' as 'visited',
    });
    expect(result).toEqual(fail('INVALID_INPUT', VISIT_ERRORS.INVALID_INPUT));
    expect(state.calls).toEqual([]);
  });

  it('저장이 막으면(이미 처리함 등) 그 실패를 그대로 돌려준다', async () => {
    state.stored = fail('ALREADY_RECORDED', VISIT_ERRORS.ALREADY_RECORDED);
    expect(await recordVisit({ reservationId: RESERVATION, result: 'visited' })).toEqual(
      state.stored,
    );
  });

  it('노쇼 저장이 막히면 고객 알림을 부르지 않는다', async () => {
    state.stored = fail('ALREADY_RECORDED', VISIT_ERRORS.ALREADY_RECORDED);
    await recordVisit({ reservationId: RESERVATION, result: 'no_show' });
    expect(state.noShowAlerts).toEqual([]);
  });

  describe('하지 않은 옵션 빼기 (S-111 ②, #659)', () => {
    it('뺀 옵션 id를 저장에 넘기고, 저장이 끝난 뒤 같은 DB·시각으로 바로 환불을 부른다', async () => {
      state.stored = ok({
        reservationId: RESERVATION,
        visitResult: 'visited',
        recordedAt: NOW.toISOString(),
      });
      const result = await recordVisit({
        reservationId: RESERVATION,
        result: 'visited',
        skippedOptionIds: ['opt-long', 'opt-treat'],
      });

      expect(result).toEqual(state.stored);
      expect(state.calls[0].input).toMatchObject({ skippedOptionIds: ['opt-long', 'opt-treat'] });
      expect(state.optionRefunds).toEqual([{ db: fakeDb, reservationId: RESERVATION, now: NOW }]);
    });

    it('저장이 막히면(고르지 않은 옵션·노쇼 등) 환불을 부르지 않는다', async () => {
      state.stored = fail('INVALID_INPUT', VISIT_ERRORS.INVALID_INPUT);
      expect(
        await recordVisit({
          reservationId: RESERVATION,
          result: 'no_show',
          skippedOptionIds: ['opt-long'],
        }),
      ).toEqual(state.stored);
      expect(state.optionRefunds).toEqual([]);
    });

    it('빈 목록이면 빼지 않은 것과 같아 환불을 부르지 않는다', async () => {
      await recordVisit({ reservationId: RESERVATION, result: 'visited', skippedOptionIds: [] });
      expect(state.calls[0].input).toMatchObject({ skippedOptionIds: [] });
      expect(state.optionRefunds).toEqual([]);
    });

    it.each([
      ['목록이 아님', 'opt-long'],
      ['빈 id', ['']],
      ['11개 이상(매물 옵션은 10줄까지)', Array.from({ length: 11 }, (_, i) => `opt-${i}`)],
    ])('모양이 틀리면(%s) INVALID_INPUT, 저장하지 않는다', async (_name, skippedOptionIds) => {
      expect(
        await recordVisit({
          reservationId: RESERVATION,
          result: 'visited',
          skippedOptionIds: skippedOptionIds as string[],
        }),
      ).toEqual(fail('INVALID_INPUT', VISIT_ERRORS.INVALID_INPUT));
      expect(state.calls).toEqual([]);
    });
  });

  describe('옵션 환불 신청에 같이 답하기 (S-111 ③, #825)', () => {
    const answered = (optionRefund: unknown, visitResult = 'visited') =>
      ok({
        reservationId: RESERVATION,
        visitResult,
        recordedAt: NOW.toISOString(),
        skippedOptionNames: [],
        optionRefund,
      });

    it('거절 사유는 앞뒤 공백을 빼고 넘기고, 빈 글자면 없음(null)으로 넘긴다', async () => {
      await recordVisit({
        reservationId: RESERVATION,
        result: 'visited',
        optionRefundRejectReason: '  클리닉은 해 드렸어요 ',
      });
      await recordVisit({
        reservationId: RESERVATION,
        result: 'visited',
        optionRefundRejectReason: '   ',
      });
      expect(
        state.calls.map((call) => (call.input as { optionRefund: unknown }).optionRefund),
      ).toEqual([
        { answeredBy: 'user-1', rejectReason: '클리닉은 해 드렸어요', byAdmin: false },
        { answeredBy: 'user-1', rejectReason: null, byAdmin: false },
      ]);
    });

    it.each([
      ['1,000자 넘음', 'ㄱ'.repeat(1001)],
      ['글자가 아님', 3],
    ])('사유 모양이 틀리면(%s) INVALID_INPUT, 저장하지 않는다', async (_name, reason) => {
      expect(
        await recordVisit({
          reservationId: RESERVATION,
          result: 'visited',
          optionRefundRejectReason: reason as string,
        }),
      ).toEqual(fail('INVALID_INPUT', VISIT_ERRORS.INVALID_INPUT));
      expect(state.calls).toEqual([]);
    });

    it('1,000자 사유는 넘긴다', async () => {
      await recordVisit({
        reservationId: RESERVATION,
        result: 'visited',
        optionRefundRejectReason: 'ㄱ'.repeat(1000),
      });
      expect(state.calls).toHaveLength(1);
    });

    it('거절한 옵션이 있으면 손님에게 거절한 옵션·일부인지·이의제기 기한을 알린다', async () => {
      state.stored = answered({
        requestId: 'req-1',
        escalated: false,
        refundedOptionNames: ['기장 추가'],
        rejectedOptionNames: ['클리닉'],
        disputeDeadlineAt: '2026-11-04T03:00:00.000Z',
      });
      await recordVisit({
        reservationId: RESERVATION,
        result: 'visited',
        optionRefundRejectReason: '클리닉은 해 드렸어요',
      });
      expect(state.requestAlerts).toEqual([
        [
          'rejected',
          {
            reservationId: RESERVATION,
            requestId: 'req-1',
            rejectedOptionNames: ['클리닉'],
            partly: true,
            disputeDeadlineAt: new Date('2026-11-04T03:00:00.000Z'),
            byAdmin: false,
          },
        ],
      ]);
    });

    it('모두 돌려주면 거절 알림을 보내지 않는다(돌려준 알림은 환불이 끝날 때 간다)', async () => {
      state.stored = answered({
        requestId: 'req-1',
        escalated: false,
        refundedOptionNames: ['클리닉'],
        rejectedOptionNames: [],
        disputeDeadlineAt: null,
      });
      await recordVisit({ reservationId: RESERVATION, result: 'visited' });
      expect(state.requestAlerts).toEqual([]);
    });

    it('노쇼로 처리해 운영자 확인으로 넘겼으면 손님에게 그것을 알린다', async () => {
      state.stored = answered(
        {
          requestId: 'req-1',
          escalated: true,
          refundedOptionNames: [],
          rejectedOptionNames: [],
          disputeDeadlineAt: null,
        },
        'no_show',
      );
      await recordVisit({ reservationId: RESERVATION, result: 'no_show' });
      expect(state.requestAlerts).toEqual([
        ['escalated', { reservationId: RESERVATION, requestId: 'req-1' }],
      ]);
      expect(state.noShowAlerts).toEqual([RESERVATION]);
    });

    it('저장이 막히면(사유 없음 등) 알리지 않는다', async () => {
      state.stored = fail('REASON_REQUIRED', VISIT_ERRORS.REASON_REQUIRED);
      expect(await recordVisit({ reservationId: RESERVATION, result: 'visited' })).toEqual(
        state.stored,
      );
      expect(state.requestAlerts).toEqual([]);
    });
  });
});

describe('샵 작업 기록 (S-415, MEMBER-18)', () => {
  const visited = (optionRefund?: unknown) =>
    ok({
      reservationId: RESERVATION,
      visitResult: 'visited',
      recordedAt: NOW.toISOString(),
      skippedOptionNames: ['기장 추가'],
      ...(optionRefund ? { optionRefund } : {}),
    });

  it('처리하면 같은 트랜잭션에서 누가 어떤 결과로 처리했고 무슨 옵션을 뺐는지 한 줄 남긴다', async () => {
    state.stored = visited();
    await recordVisit({
      reservationId: RESERVATION,
      result: 'visited',
      skippedOptionIds: ['opt-long'],
    });
    expect(state.recorded).toEqual([
      {
        tx: 'tx',
        actor: MEMBER,
        entries: [
          {
            action: 'reservation.visit',
            targetId: RESERVATION,
            detail: { result: 'visited', skippedOptionIds: ['opt-long'] },
          },
        ],
      },
    ]);
  });

  it('옵션 환불 신청에 같이 답했으면 그 신청과 거절한 옵션 수를 남기고, 옵션 이름과 거절 사유는 남기지 않는다', async () => {
    state.stored = visited({
      requestId: 'req-1',
      escalated: false,
      refundedOptionNames: ['기장 추가'],
      rejectedOptionNames: ['클리닉', '파츠'],
      disputeDeadlineAt: '2026-11-04T03:00:00.000Z',
    });
    await recordVisit({
      reservationId: RESERVATION,
      result: 'visited',
      skippedOptionIds: ['opt-long'],
      optionRefundRejectReason: '두 가지는 해 드렸어요',
    });
    expect(state.recorded).toMatchObject([
      {
        entries: [
          {
            detail: {
              result: 'visited',
              skippedOptionIds: ['opt-long'],
              optionRefundRequestId: 'req-1',
              rejectedOptionCount: 2,
              escalated: false,
            },
          },
        ],
      },
    ]);
    expect(JSON.stringify(state.recorded)).not.toMatch(/클리닉|해 드렸어요/);
  });

  it('저장이 막히면 남기지 않는다', async () => {
    state.stored = fail('ALREADY_RECORDED', VISIT_ERRORS.ALREADY_RECORDED);
    await recordVisit({ reservationId: RESERVATION, result: 'visited' });
    expect(state.recorded).toEqual([]);
  });

  it('기록을 남기지 못하면 성공으로 끝내지 않고, 알림도 환불도 하지 않는다', async () => {
    state.recordError = new Error('기록 실패');
    await expect(
      recordVisit({
        reservationId: RESERVATION,
        result: 'no_show',
        skippedOptionIds: ['opt-long'],
      }),
    ).rejects.toThrow('기록 실패');
    expect(state.noShowAlerts).toEqual([]);
    expect(state.optionRefunds).toEqual([]);
  });
});

describe('서비스 점검 (A-117, OPS-22)', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each(['payments_only', 'full'])(
    '%s이면 옵션을 뺀(바로 환불하는) 방문 완료는 저장하지 않는다',
    async (mode) => {
      vi.stubEnv('MAINTENANCE_MODE', mode);
      expect(
        await recordVisit({
          reservationId: RESERVATION,
          result: 'visited',
          skippedOptionIds: ['opt-long'],
        }),
      ).toMatchObject({ ok: false, error: { code: 'MAINTENANCE' } });
      expect(state.calls).toEqual([]);
      expect(state.optionRefunds).toEqual([]);
    },
  );

  it('옵션을 빼지 않은 방문 완료와 노쇼는 돈이 움직이지 않아서 점검 중에도 처리한다', async () => {
    vi.stubEnv('MAINTENANCE_MODE', 'payments_only');
    expect(
      await recordVisit({ reservationId: RESERVATION, result: 'visited', skippedOptionIds: [] }),
    ).toEqual(state.stored);
    expect(await recordVisit({ reservationId: RESERVATION, result: 'no_show' })).toEqual(
      state.stored,
    );
    expect(state.calls).toHaveLength(2);
  });
});
