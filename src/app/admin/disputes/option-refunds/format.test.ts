// 운영자 확인으로 넘어온 이유(S-111 ③ 4번, #825): 답 기한 전에 넘어왔으면 노쇼 처리, 아니면 24시간 안에 답하지 않음,
// 넘어오지 않고 운영자가 방문 완료 창에서 바로 답했으면 없음.

import { describe, expect, it } from 'vitest';

import { escalationReason, optionRefundDetailHref, optionRefundsHref } from './format';

const DUE = new Date('2026-12-15T12:30:00+09:00');

describe('optionRefundsHref', () => {
  it('쪽을 적고, 1쪽은 적지 않는다(#1010)', () => {
    expect(optionRefundsHref()).toBe('/admin/disputes/option-refunds');
    expect(optionRefundsHref({ query: '', page: 1 })).toBe('/admin/disputes/option-refunds');
    expect(optionRefundsHref({ page: 2 })).toBe('/admin/disputes/option-refunds?page=2');
  });

  it('쪽을 넘겨도 검색어가 남는다(#1075)', () => {
    expect(optionRefundsHref({ query: 'a b', page: 2 })).toBe(
      '/admin/disputes/option-refunds?q=a+b&page=2',
    );
  });
});

describe('escalationReason', () => {
  const open = { answerDueAt: DUE, answeredAt: null };

  it('답 기한 전에 넘어왔으면 노쇼로 처리된 것이다', () => {
    const escalatedAt = new Date(DUE.getTime() - 1);
    expect(escalationReason({ ...open, escalatedAt })).toBe('노쇼로 처리됨');
    // 나중에 운영자가 답해도 이유는 그대로다
    expect(escalationReason({ ...open, escalatedAt, answeredAt: DUE })).toBe('노쇼로 처리됨');
  });

  it('답 기한과 같은 시각부터, 또는 넘기는 작업 전이면 24시간 안에 답하지 않은 것이다', () => {
    expect(escalationReason({ ...open, escalatedAt: DUE })).toBe('24시간 안에 답하지 않음');
    expect(escalationReason({ ...open, escalatedAt: null })).toBe('24시간 안에 답하지 않음');
    // 넘기는 작업 전에 운영자가 답했다
    expect(escalationReason({ answerDueAt: DUE, escalatedAt: DUE, answeredAt: DUE })).toBe(
      '24시간 안에 답하지 않음',
    );
  });

  it('답 기한 전에 운영자가 방문 완료 창에서 바로 답한 신청은 넘어온 이유가 없다', () => {
    const at = new Date(DUE.getTime() - 60_000);
    expect(escalationReason({ answerDueAt: DUE, escalatedAt: at, answeredAt: at })).toBeNull();
  });
});

it('목록에서 예약 상세의 옵션 환불 신청 칸으로 간다', () => {
  expect(optionRefundDetailHref('r-1')).toBe('/admin/reservations/r-1#option-refund');
});
