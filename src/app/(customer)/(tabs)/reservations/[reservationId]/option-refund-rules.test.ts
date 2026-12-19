import { describe, expect, it } from 'vitest';

import { SITE_NAME } from '@/lib/site';
import type { DisputeState } from '@/server/disputes/types';
import type {
  OptionRefundBlockReason,
  OptionRefundRequestView,
  OptionRefundStatusView,
} from '@/server/refunds/option-refund-request-types';

import { optionRefundCardView, toggleRequestOption } from './option-refund-rules';

// 기댓값 출처: 명세 S-111 ③(docs/stage3-spec.md), #825 12/11·12/13 nnoinn 결정(결과는 옵션마다, 거절된 옵션은 다시 신청하지 못하고
// 이의제기로, 닫힘 상태), 신청 기한은 이의제기 접수 기한과 같고(영업일 48시간) 원장님 답 기한은 24시간(VISIT-07)

const LONG = { id: 'long', name: '어깨 아래 기장', amount: 5000 };
const CLINIC = { id: 'clinic', name: '클리닉', amount: 10000 };
const SCALP = { id: 'scalp', name: '두피 스케일링', amount: 8000 };

/** 2026-12-18(금) 18:00 KST */
const DEADLINE = '2026-12-18T09:00:00.000Z';

function statusView(over: Partial<OptionRefundStatusView> = {}): OptionRefundStatusView {
  return {
    canRequest: false,
    blockedReason: null,
    deadlineAt: DEADLINE,
    requestableOptions: [],
    latest: null,
    serverNow: '2026-12-16T05:00:00.000Z',
    ...over,
  };
}

function request(over: Partial<OptionRefundRequestView> = {}): OptionRefundRequestView {
  return {
    id: 'request-1',
    // 2026-12-16(수) 13:30 KST, 답 기한은 24시간 뒤
    requestedAt: '2026-12-16T04:30:00.000Z',
    answerDueAt: '2026-12-17T04:30:00.000Z',
    status: 'pending',
    options: [{ ...CLINIC, result: null }],
    rejectReason: null,
    answeredAt: null,
    ...over,
  };
}

/** 원장님이 어깨 아래 기장은 거절하고 클리닉은 돌려준 신청 */
const PARTLY_ANSWERED = request({
  status: 'answered',
  options: [
    { ...LONG, result: 'rejected' },
    { ...CLINIC, result: 'refunded' },
  ],
  rejectReason: '어깨 아래 기장이라 기장 추가 요금을 받았어요.',
  answeredAt: '2026-12-16T08:00:00.000Z',
});

describe('받지 않은 옵션 환불 신청 칸 (S-111 ③)', () => {
  it('신청한 적 없고 지금 신청할 수 없으면(옵션 없음·시작 전·기한 지남·취소·무효·노쇼) 칸을 그리지 않는다', () => {
    const reasons: OptionRefundBlockReason[] = [
      'NO_OPTIONS',
      'NOT_STARTED',
      'DEADLINE_PASSED',
      'NOT_ALLOWED',
    ];
    for (const blockedReason of reasons) {
      expect(optionRefundCardView(statusView({ blockedReason }), 'open'), blockedReason).toBeNull();
    }
    // 신청할 수 있다고 와도 고를 옵션이 없으면 버튼을 두지 않는다
    expect(optionRefundCardView(statusView({ canRequest: true }), 'open')).toBeNull();
  });

  it('신청한 적 없고 신청할 수 있으면 기한 안내와 서버가 준 옵션만 고르게 한다', () => {
    const view = optionRefundCardView(
      statusView({ canRequest: true, requestableOptions: [LONG, CLINIC] }),
      'open',
    );
    expect(view).toEqual({
      latest: null,
      request: {
        text: '결제한 옵션 중 받지 않은 것은 12/18(금) 18:00까지 환불을 신청할 수 있어요.',
        options: [LONG, CLINIC],
      },
    });
  });

  it('원장님이 아직 방문 처리 전이라 기한이 정해지지 않았으면 처리 뒤 영업일 기준 48시간으로 안내한다', () => {
    const view = optionRefundCardView(
      statusView({ canRequest: true, deadlineAt: null, requestableOptions: [CLINIC] }),
      'open',
    );
    expect(view?.request?.text).toBe(
      '결제한 옵션 중 받지 않은 것은 원장님이 방문 처리한 뒤 영업일 기준 48시간까지 환불을 신청할 수 있어요.',
    );
  });

  it('원장님 답을 기다리면 배지와 신청 시각·신청한 옵션·답 기한(신청 + 24시간)을 보이고, 결과와 신청 버튼은 없다', () => {
    const view = optionRefundCardView(
      statusView({ blockedReason: 'REQUEST_PENDING', latest: request() }),
      'open',
    );
    expect(view).toEqual({
      latest: {
        badge: { label: '원장님 확인 중', closed: false },
        requestedText: '12/16(수) 13:30에 신청했어요.',
        lines: [{ ...CLINIC, result: null }],
        statusText: `원장님이 12/17(목) 13:30까지 답해요. 답이 없으면 ${SITE_NAME}가 확인해요.`,
        refundedNote: null,
        rejectReasonText: null,
        rejectedNote: null,
      },
      request: null,
    });
  });

  it('원장님이 답하지 않아 운영자 확인으로 넘어가면 투리 확인 중이고 확인이 끝나면 알린다고 안내한다', () => {
    const view = optionRefundCardView(
      statusView({
        blockedReason: 'REQUEST_PENDING',
        latest: request({ status: 'admin_review' }),
      }),
      'open',
    );
    expect(view?.latest?.badge).toEqual({ label: `${SITE_NAME} 확인 중`, closed: false });
    expect(view?.latest?.statusText).toBe(
      `${SITE_NAME}가 확인하고 있어요. 확인이 끝나면 알려 드릴게요.`,
    );
    expect(view?.latest?.lines).toEqual([{ ...CLINIC, result: null }]);
    expect(view?.request).toBeNull();
  });

  it('답을 받으면 옵션마다 돌려줌·거절을 붙이고, 거절 사유와 다시 신청할 수 없다는 안내, 이의제기를 받을 수 있으면 아래 이의제기로 이어 준다', () => {
    const view = optionRefundCardView(
      statusView({ blockedReason: 'NO_OPTIONS', latest: PARTLY_ANSWERED }),
      'open',
    );
    expect(view).toEqual({
      latest: {
        badge: null,
        requestedText: '12/16(수) 13:30에 신청했어요.',
        lines: [
          { ...LONG, result: { kind: 'rejected', label: '거절' } },
          { ...CLINIC, result: { kind: 'refunded', label: '돌려줌' } },
        ],
        statusText: null,
        refundedNote: '돌려받는 금액은 환불이 끝나면 위 환불 내역에 보여요.',
        rejectReasonText: '거절 사유: 어깨 아래 기장이라 기장 추가 요금을 받았어요.',
        rejectedNote:
          '거절된 옵션은 다시 신청할 수 없어요. 받지 못했다면 아래 이의제기로 알려 주세요.',
      },
      request: null,
    });
  });

  it('이의제기를 받을 수 없으면(이미 접수함·기한 지남·받지 않는 예약·못 읽음) 이의제기로 이어 주지 않는다', () => {
    const states: (DisputeState | null)[] = ['submitted', 'closed', 'not_open', null];
    for (const state of states) {
      const view = optionRefundCardView(statusView({ latest: PARTLY_ANSWERED }), state);
      expect(view?.latest?.rejectedNote, String(state)).toBe(
        '거절된 옵션은 다시 신청할 수 없어요.',
      );
    }
  });

  it('모두 돌려줬으면 거절 사유·안내가 없고, 모두 거절했으면 돌려받는 금액 안내가 없다', () => {
    const allRefunded = optionRefundCardView(
      statusView({
        latest: request({
          status: 'answered',
          options: [{ ...CLINIC, result: 'refunded' }],
          answeredAt: '2026-12-16T08:00:00.000Z',
        }),
      }),
      'open',
    );
    expect(allRefunded?.latest).toMatchObject({
      refundedNote: '돌려받는 금액은 환불이 끝나면 위 환불 내역에 보여요.',
      rejectReasonText: null,
      rejectedNote: null,
    });

    const allRejected = optionRefundCardView(
      statusView({
        latest: request({
          status: 'answered',
          options: [{ ...CLINIC, result: 'rejected' }],
          rejectReason: '클리닉을 했어요.',
          answeredAt: '2026-12-16T08:00:00.000Z',
        }),
      }),
      'open',
    );
    expect(allRejected?.latest).toMatchObject({
      refundedNote: null,
      rejectReasonText: '거절 사유: 클리닉을 했어요.',
    });
  });

  it('답을 받은 뒤 신청하지 않은 옵션이 남았으면 기한까지 더 신청할 수 있고, 고를 수 있는 옵션은 남은 것뿐이다', () => {
    const view = optionRefundCardView(
      statusView({ canRequest: true, requestableOptions: [SCALP], latest: PARTLY_ANSWERED }),
      'open',
    );
    expect(view?.latest?.lines.map((line) => line.result?.label)).toEqual(['거절', '돌려줌']);
    expect(view?.request).toEqual({
      text: '받지 않은 옵션이 더 있으면 12/18(금) 18:00까지 신청할 수 있어요.',
      options: [SCALP],
    });
  });

  it('예약이 무효·합의 후 취소로 끝나 닫힌 신청은 닫힘 배지와 안내만 보이고 옵션 결과를 붙이지 않는다', () => {
    const view = optionRefundCardView(
      statusView({
        blockedReason: 'NOT_ALLOWED',
        latest: request({
          status: 'closed',
          options: [
            { ...LONG, result: null },
            // 닫힌 신청은 결과가 비어 있지만, 있어도 답한 신청이 아니라서 붙이지 않는다
            { ...CLINIC, result: 'refunded' },
          ],
        }),
      }),
      'open',
    );
    expect(view?.latest).toEqual({
      badge: { label: '닫힘', closed: true },
      requestedText: '12/16(수) 13:30에 신청했어요.',
      lines: [
        { ...LONG, result: null },
        { ...CLINIC, result: null },
      ],
      statusText: '예약이 취소되거나 무효가 되어 신청을 닫았어요.',
      refundedNote: null,
      rejectReasonText: null,
      rejectedNote: null,
    });
    expect(view?.request).toBeNull();
  });
});

describe('고르는 창에서 옵션 켜고 끄기', () => {
  const options = [LONG, CLINIC, SCALP];

  it('고른 옵션은 누른 순서와 상관없이 늘 서버가 준 순서이고, 끄면 빠진다', () => {
    let selected = toggleRequestOption(options, [], SCALP.id, true);
    selected = toggleRequestOption(options, selected, LONG.id, true);
    expect(selected).toEqual([LONG.id, SCALP.id]);
    expect(toggleRequestOption(options, selected, LONG.id, false)).toEqual([SCALP.id]);
  });

  it('고를 수 있는 옵션이 아닌 id는 버린다', () => {
    expect(toggleRequestOption(options, ['gone'], CLINIC.id, true)).toEqual([CLINIC.id]);
    expect(toggleRequestOption(options, [], 'gone', true)).toEqual([]);
  });
});
