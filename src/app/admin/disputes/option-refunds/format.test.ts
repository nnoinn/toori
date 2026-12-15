// 운영자 확인으로 넘어온 이유(S-111 ③ 4번, #825): 답 기한 전에 넘어왔으면 노쇼 처리, 아니면 24시간 안에 답하지 않음.

import { describe, expect, it } from 'vitest';

import { escalationReason, optionRefundDetailHref } from './format';

const DUE = new Date('2026-12-15T12:30:00+09:00');

describe('escalationReason', () => {
  it('답 기한 전에 넘어왔으면 원장님이 노쇼로 처리한 것이다', () => {
    expect(escalationReason({ escalatedAt: new Date(DUE.getTime() - 1), answerDueAt: DUE })).toBe(
      '원장님이 노쇼로 처리함',
    );
  });

  it('답 기한과 같은 시각부터, 또는 넘기는 작업 전이면 24시간 안에 답하지 않은 것이다', () => {
    expect(escalationReason({ escalatedAt: DUE, answerDueAt: DUE })).toBe(
      '24시간 안에 답하지 않음',
    );
    expect(escalationReason({ escalatedAt: null, answerDueAt: DUE })).toBe(
      '24시간 안에 답하지 않음',
    );
  });
});

it('목록에서 예약 상세의 옵션 환불 신청 칸으로 간다', () => {
  expect(optionRefundDetailHref('r-1')).toBe('/admin/reservations/r-1#option-refund');
});
