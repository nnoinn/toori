// 받지 않은 옵션 환불 신청(S-111 ③, #825)의 규칙. DB 없이 계산만 본다.
// 기댓값의 근거: docs/stage3-spec.md S-111 ③ 1·4·5번(서비스 시작 뒤부터 이의제기 접수 기한 안, 답을 기다리는 신청은 예약 하나에 하나,
// 돌려준·거절된 옵션은 다시 신청할 수 없음), CLAUDE.md 이의제기 기한(영업일 48시간), #825 12/10 확정(원장님 답 24시간),
// 12/11 결정(방문 완료 창: 뺀 채 처리하면 돌려줌·다시 체크하면 거절, 결과는 옵션마다, 거절 뒤 영업일 48시간 이의제기), 12/13 🟡 2번(노쇼는 운영자 확인)

import { describe, expect, it } from 'vitest';

import {
  adminOptionRefundBlockReason,
  canRefundOptions,
  currentOptionRefundStatus,
  isOpenOptionRefund,
  optionRefundAmount,
  optionRefundAnswerMemo,
  optionRefundAnswerBlockReason,
  optionRefundAnswerDueAt,
  optionRefundBlockReason,
  optionRefundDeadline,
  optionRefundHistory,
  optionRefundVisitAnswer,
  pickRequestOptions,
  requestableOptions,
  splitOptionRefundAnswer,
  type OptionRefundHistory,
  type OptionRefundRequestTarget,
} from './option-refund-request-rules';

// 2026-12-14(월) 10:00 한국 시간 시작, 12:00에 방문 완료 처리. 12/14~12/16은 평일이고 공휴일이 아니다
const START = new Date('2026-12-14T10:00:00+09:00');
const RECORDED = new Date('2026-12-14T12:00:00+09:00');
// 처리 시각 + 영업일 48시간 = 12/16(수) 12:00
const DEADLINE = new Date('2026-12-16T12:00:00+09:00');

const OPTIONS = [
  { id: 'opt-long', name: '기장 추가', amount: 5_000 },
  { id: 'opt-clinic', name: '클리닉', amount: 10_000, group: 'care' },
  { id: 'opt-parts', name: '파츠', amount: 3_000 },
];

function target(values: Partial<OptionRefundRequestTarget> = {}): OptionRefundRequestTarget {
  return {
    status: 'completed',
    visitResult: 'visited',
    startAt: START,
    visitRecordedAt: RECORDED,
    cancelledAt: null,
    voidedAt: null,
    orderOptions: OPTIONS,
    refundedOptionIds: [],
    ...values,
  };
}

const NO_HISTORY: OptionRefundHistory = {
  rejectedOptionIds: [],
  openOptionIds: [],
  hasOpenRequest: false,
};

describe('신청할 수 없는 이유', () => {
  const now = new Date('2026-12-15T09:00:00+09:00');

  it('취소·무효·노쇼 예약은 옵션이 있어도 신청할 수 없다', () => {
    expect(
      optionRefundBlockReason(
        target({ status: 'cancelled', visitResult: null, cancelledAt: RECORDED }),
        NO_HISTORY,
        now,
      ),
    ).toBe('NOT_ALLOWED');
    expect(optionRefundBlockReason(target({ voidedAt: RECORDED }), NO_HISTORY, now)).toBe(
      'NOT_ALLOWED',
    );
    expect(optionRefundBlockReason(target({ visitResult: 'no_show' }), NO_HISTORY, now)).toBe(
      'NOT_ALLOWED',
    );
  });

  it('고른 옵션이 아예 없으면 시작 전이어도 NO_OPTIONS다(화면이 칸을 그리지 않게)', () => {
    const before = new Date(START.getTime() - 1);
    expect(
      optionRefundBlockReason(
        target({ status: 'confirmed', visitResult: null, visitRecordedAt: null, orderOptions: [] }),
        NO_HISTORY,
        before,
      ),
    ).toBe('NO_OPTIONS');
  });

  it('서비스 시작 전에는 NOT_STARTED이고, 딱 시작 시각부터 신청할 수 있다', () => {
    const confirmed = target({ status: 'confirmed', visitResult: null, visitRecordedAt: null });
    expect(optionRefundBlockReason(confirmed, NO_HISTORY, new Date(START.getTime() - 1))).toBe(
      'NOT_STARTED',
    );
    expect(optionRefundBlockReason(confirmed, NO_HISTORY, START)).toBeNull();
  });

  it('방문·노쇼 처리 전이면 기한이 아직 없어서, 시작 뒤 언제든 신청할 수 있다', () => {
    const confirmed = target({ status: 'confirmed', visitResult: null, visitRecordedAt: null });
    expect(optionRefundDeadline(confirmed)).toBeNull();
    expect(
      optionRefundBlockReason(confirmed, NO_HISTORY, new Date('2026-12-20T10:00:00+09:00')),
    ).toBeNull();
  });

  it('신청 기한은 이의제기 접수 기한(처리 시각부터 영업일 48시간)이고, 기한과 같은 시각부터 막는다', () => {
    expect(optionRefundDeadline(target())).toEqual(DEADLINE);
    expect(
      optionRefundBlockReason(target(), NO_HISTORY, new Date(DEADLINE.getTime() - 1)),
    ).toBeNull();
    expect(optionRefundBlockReason(target(), NO_HISTORY, DEADLINE)).toBe('DEADLINE_PASSED');
  });

  it('옵션이 거절돼 이의제기 기한이 늦어져도 신청 기한은 늘어나지 않는다', () => {
    const rejectedLate = { ...target(), optionRejectedAt: new Date('2026-12-16T11:00:00+09:00') };
    expect(optionRefundDeadline(rejectedLate)).toEqual(DEADLINE);
    expect(optionRefundBlockReason(rejectedLate, NO_HISTORY, DEADLINE)).toBe('DEADLINE_PASSED');
  });

  it('답을 기다리는 신청이 있으면 REQUEST_PENDING이다', () => {
    expect(
      optionRefundBlockReason(
        target(),
        { rejectedOptionIds: [], openOptionIds: ['opt-long'], hasOpenRequest: true },
        now,
      ),
    ).toBe('REQUEST_PENDING');
  });

  it('남은 옵션이 모두 돌려줬거나 거절됐으면 NO_OPTIONS다', () => {
    expect(
      optionRefundBlockReason(
        target({ refundedOptionIds: ['opt-long', 'opt-parts'] }),
        { rejectedOptionIds: ['opt-clinic'], openOptionIds: [], hasOpenRequest: false },
        now,
      ),
    ).toBe('NO_OPTIONS');
    expect(
      optionRefundBlockReason(
        target({ refundedOptionIds: ['opt-long', 'opt-parts'] }),
        NO_HISTORY,
        now,
      ),
    ).toBeNull();
  });
});

describe('신청할 수 있는 옵션', () => {
  it('돌려준 옵션·거절된 옵션·답을 기다리는 신청의 옵션을 빼고 주문 순서 그대로 이름·금액만 준다', () => {
    expect(requestableOptions(target(), NO_HISTORY)).toEqual([
      { id: 'opt-long', name: '기장 추가', amount: 5_000 },
      { id: 'opt-clinic', name: '클리닉', amount: 10_000 },
      { id: 'opt-parts', name: '파츠', amount: 3_000 },
    ]);
    expect(
      requestableOptions(target({ refundedOptionIds: ['opt-long'] }), {
        rejectedOptionIds: ['opt-parts'],
        openOptionIds: [],
      }),
    ).toEqual([{ id: 'opt-clinic', name: '클리닉', amount: 10_000 }]);
    expect(
      requestableOptions(target(), { rejectedOptionIds: [], openOptionIds: ['opt-clinic'] }),
    ).toEqual([
      { id: 'opt-long', name: '기장 추가', amount: 5_000 },
      { id: 'opt-parts', name: '파츠', amount: 3_000 },
    ]);
  });

  it('고른 신청 옵션은 하나 이상, 겹치지 않고, 모두 신청할 수 있는 옵션이어야 하고 주문 순서로 돌려준다', () => {
    const requestable = requestableOptions(target({ refundedOptionIds: ['opt-long'] }), NO_HISTORY);
    expect(pickRequestOptions(requestable, ['opt-parts', 'opt-clinic'])).toEqual([
      { id: 'opt-clinic', name: '클리닉', amount: 10_000 },
      { id: 'opt-parts', name: '파츠', amount: 3_000 },
    ]);
    expect(pickRequestOptions(requestable, [])).toBeNull();
    expect(pickRequestOptions(requestable, ['opt-parts', 'opt-parts'])).toBeNull();
    // 이미 돌려준 옵션
    expect(pickRequestOptions(requestable, ['opt-long'])).toBeNull();
    // 고르지 않은 옵션
    expect(pickRequestOptions(requestable, ['opt-unknown'])).toBeNull();
  });
});

describe('지난 신청과 상태', () => {
  it('거절된 옵션은 모든 신청에서 모으고, 답을 기다리는 신청(기다림·운영자 확인)의 옵션만 열린 것으로 본다', () => {
    expect(
      optionRefundHistory([
        {
          status: 'admin_review',
          items: [{ optionId: 'opt-parts', result: null }],
        },
        {
          status: 'answered',
          items: [
            { optionId: 'opt-long', result: 'refunded' },
            { optionId: 'opt-clinic', result: 'rejected' },
          ],
        },
        { status: 'closed', items: [{ optionId: 'opt-long', result: null }] },
      ]),
    ).toEqual({
      rejectedOptionIds: ['opt-clinic'],
      openOptionIds: ['opt-parts'],
      hasOpenRequest: true,
    });
    expect(
      optionRefundHistory([{ status: 'closed', items: [{ optionId: 'opt-long', result: null }] }]),
    ).toEqual(NO_HISTORY);
  });

  it('원장님 답 기한은 신청 시각 + 24시간이다', () => {
    expect(optionRefundAnswerDueAt(new Date('2026-12-15T09:30:00+09:00'))).toEqual(
      new Date('2026-12-16T09:30:00+09:00'),
    );
  });

  it('답 기한이 지난 기다림은 넘기는 작업 전이라도 운영자 확인으로 본다(기한과 같은 시각부터)', () => {
    const due = new Date('2026-12-16T09:30:00+09:00');
    expect(
      currentOptionRefundStatus(
        { status: 'pending', answerDueAt: due },
        new Date(due.getTime() - 1),
      ),
    ).toBe('pending');
    expect(currentOptionRefundStatus({ status: 'pending', answerDueAt: due }, due)).toBe(
      'admin_review',
    );
    expect(
      currentOptionRefundStatus(
        { status: 'answered', answerDueAt: due },
        new Date('2026-12-20T00:00:00+09:00'),
      ),
    ).toBe('answered');
  });

  it('답을 기다리는 신청은 기다림·운영자 확인뿐이다', () => {
    expect(isOpenOptionRefund('pending')).toBe(true);
    expect(isOpenOptionRefund('admin_review')).toBe(true);
    expect(isOpenOptionRefund('answered')).toBe(false);
    expect(isOpenOptionRefund('closed')).toBe(false);
  });
});

describe('원장님이 답할 수 있는지', () => {
  const due = new Date('2026-12-15T12:00:00+09:00');
  const pending = { status: 'pending' as const, answerDueAt: due };
  const now = new Date('2026-12-15T09:00:00+09:00');

  it('방문 처리 뒤 답 기한 전의 기다림이면 답할 수 있다', () => {
    expect(optionRefundAnswerBlockReason(target(), pending, now)).toBeNull();
  });

  it('방문 처리 전이면 VISIT_NOT_RECORDED(방문 완료 창에서 답한다)', () => {
    expect(
      optionRefundAnswerBlockReason(
        target({ status: 'confirmed', visitResult: null, visitRecordedAt: null }),
        pending,
        now,
      ),
    ).toBe('VISIT_NOT_RECORDED');
  });

  it('답 기한과 같은 시각부터, 이미 답했거나 운영자 확인·닫힘이면 NOT_PENDING', () => {
    expect(
      optionRefundAnswerBlockReason(target(), pending, new Date(due.getTime() - 1)),
    ).toBeNull();
    expect(optionRefundAnswerBlockReason(target(), pending, due)).toBe('NOT_PENDING');
    for (const status of ['answered', 'admin_review', 'closed'] as const) {
      expect(optionRefundAnswerBlockReason(target(), { status, answerDueAt: due }, now)).toBe(
        'NOT_PENDING',
      );
    }
  });

  it('취소·무효·노쇼로 끝난 예약이면 NOT_PENDING', () => {
    expect(
      optionRefundAnswerBlockReason(
        target({ status: 'cancelled', visitResult: null, cancelledAt: RECORDED }),
        pending,
        now,
      ),
    ).toBe('NOT_PENDING');
    expect(optionRefundAnswerBlockReason(target({ voidedAt: RECORDED }), pending, now)).toBe(
      'NOT_PENDING',
    );
    expect(optionRefundAnswerBlockReason(target({ visitResult: 'no_show' }), pending, now)).toBe(
      'NOT_PENDING',
    );
  });
});

describe('운영자가 대신 답할 수 있는지', () => {
  const NOW = new Date('2026-12-15T12:30:00+09:00');
  const visited = { status: 'completed', visitResult: 'visited', voidedAt: null } as const;
  const review = {
    status: 'admin_review',
    answerDueAt: new Date('2026-12-16T12:30:00+09:00'),
  } as const;

  it('운영자 확인으로 넘어온 신청에 답한다. 넘기는 작업 전이라도 답 기한이 되었으면 답한다', () => {
    expect(adminOptionRefundBlockReason(visited, review, NOW)).toBeNull();
    expect(
      adminOptionRefundBlockReason(visited, { status: 'pending', answerDueAt: NOW }, NOW),
    ).toBeNull();
  });

  it('원장님이 답할 시간이 남았으면 OWNER_TURN', () => {
    expect(
      adminOptionRefundBlockReason(
        visited,
        { status: 'pending', answerDueAt: new Date(NOW.getTime() + 1) },
        NOW,
      ),
    ).toBe('OWNER_TURN');
  });

  it('이미 답했거나 닫혔거나, 예약이 취소·무효로 끝났으면 NOT_OPEN', () => {
    for (const status of ['answered', 'closed'] as const) {
      expect(adminOptionRefundBlockReason(visited, { ...review, status }, NOW)).toBe('NOT_OPEN');
    }
    expect(adminOptionRefundBlockReason({ ...visited, status: 'cancelled' }, review, NOW)).toBe(
      'NOT_OPEN',
    );
    expect(adminOptionRefundBlockReason({ ...visited, voidedAt: NOW }, review, NOW)).toBe(
      'NOT_OPEN',
    );
  });

  it('방문·노쇼 처리 전이면 VISIT_NOT_RECORDED, 노쇼면 답할 수 있지만 돌려줄 수는 없다', () => {
    const before = { status: 'confirmed', visitResult: null, voidedAt: null } as const;
    expect(adminOptionRefundBlockReason(before, review, NOW)).toBe('VISIT_NOT_RECORDED');
    const noShow = { ...visited, visitResult: 'no_show' } as const;
    expect(adminOptionRefundBlockReason(noShow, review, NOW)).toBeNull();
    expect(canRefundOptions(noShow)).toBe(false);
    expect(canRefundOptions(before)).toBe(false);
    expect(canRefundOptions(visited)).toBe(true);
  });
});

describe('원장님 답 나누기', () => {
  it('신청한 옵션 중 돌려줄 것만 돌려주고 나머지는 거절이다(옵션마다, 주문 순서)', () => {
    expect(
      splitOptionRefundAnswer(OPTIONS, ['opt-parts', 'opt-long', 'opt-clinic'], ['opt-clinic']),
    ).toEqual({
      refunded: [{ id: 'opt-clinic', name: '클리닉', amount: 10_000 }],
      rejected: [
        { id: 'opt-long', name: '기장 추가', amount: 5_000 },
        { id: 'opt-parts', name: '파츠', amount: 3_000 },
      ],
    });
    // 빈 목록이면 모두 거절, 모두 고르면 모두 돌려줌
    expect(splitOptionRefundAnswer(OPTIONS, ['opt-long'], [])).toEqual({
      refunded: [],
      rejected: [{ id: 'opt-long', name: '기장 추가', amount: 5_000 }],
    });
    expect(splitOptionRefundAnswer(OPTIONS, ['opt-long'], ['opt-long'])?.rejected).toEqual([]);
  });

  it('신청하지 않은 옵션을 돌려주거나 같은 id를 두 번 넣으면 null', () => {
    expect(splitOptionRefundAnswer(OPTIONS, ['opt-long'], ['opt-clinic'])).toBeNull();
    expect(
      splitOptionRefundAnswer(OPTIONS, ['opt-long', 'opt-clinic'], ['opt-long', 'opt-long']),
    ).toBeNull();
  });

  it('방문 완료 창: 신청한 옵션 중 뺀 것은 돌려주고 다시 체크한 것은 거절, 신청 밖의 뺀 옵션은 답에 넣지 않는다', () => {
    expect(
      optionRefundVisitAnswer({
        result: 'visited',
        orderOptions: OPTIONS,
        requestedOptionIds: ['opt-long', 'opt-clinic'],
        skippedOptionIds: ['opt-clinic', 'opt-parts'],
      }),
    ).toEqual({
      kind: 'answer',
      refunded: [{ id: 'opt-clinic', name: '클리닉', amount: 10_000 }],
      rejected: [{ id: 'opt-long', name: '기장 추가', amount: 5_000 }],
    });
  });

  it('방문 완료 창: 노쇼로 처리하면 운영자 확인으로 넘긴다', () => {
    expect(
      optionRefundVisitAnswer({
        result: 'no_show',
        orderOptions: OPTIONS,
        requestedOptionIds: ['opt-long'],
        skippedOptionIds: [],
      }),
    ).toEqual({ kind: 'escalate' });
  });

  it('처리 기록의 결과 부분: 있는 것만 돌려줌·거절 순서로', () => {
    const both = { refundedOptionNames: ['기장 추가'], rejectedOptionNames: ['클리닉', '파츠'] };
    expect(optionRefundAnswerMemo(both)).toBe('돌려줌 기장 추가 · 거절 클리닉, 파츠');
    expect(optionRefundAnswerMemo({ ...both, refundedOptionNames: [] })).toBe('거절 클리닉, 파츠');
    expect(optionRefundAnswerMemo({ ...both, rejectedOptionNames: [] })).toBe('돌려줌 기장 추가');
  });

  it('돌려줄 금액은 옵션 금액이되 아직 돌려주지 않은 결제액까지다', () => {
    expect(optionRefundAmount(10_000, { paidAmount: 55_000, refundedAmount: 0 })).toBe(10_000);
    expect(optionRefundAmount(10_000, { paidAmount: 14_000, refundedAmount: 6_000 })).toBe(8_000);
    expect(optionRefundAmount(10_000, { paidAmount: 5_000, refundedAmount: 6_000 })).toBe(0);
  });
});
