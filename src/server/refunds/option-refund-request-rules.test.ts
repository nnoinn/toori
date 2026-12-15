// 받지 않은 옵션 환불 신청(S-111 ③, #825)의 규칙. DB 없이 계산만 본다.
// 기댓값의 근거: docs/stage3-spec.md S-111 ③ 1·4·5번(서비스 시작 뒤부터 이의제기 접수 기한 안, 답을 기다리는 신청은 예약 하나에 하나,
// 돌려준·거절된 옵션은 다시 신청할 수 없음), CLAUDE.md 이의제기 기한(영업일 48시간), #825 12/10 확정(원장님 답 24시간)

import { describe, expect, it } from 'vitest';

import {
  currentOptionRefundStatus,
  isOpenOptionRefund,
  optionRefundAnswerDueAt,
  optionRefundBlockReason,
  optionRefundDeadline,
  optionRefundHistory,
  type OptionRefundHistory,
  type OptionRefundRequestTarget,
  pickRequestOptions,
  requestableOptions,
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
