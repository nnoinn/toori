// 방문·노쇼를 처리할 수 있는지(visitBlockReason, canRecordVisit). 시작 시각 경계와 예약 상태별로 본다.
// 방문 처리 때 뺀 옵션(pickSkippedOptions, S-111 ②)은 노쇼·고르지 않은 옵션을 막는지와 돌려줄 금액의 상한을 본다.

import { describe, expect, it } from 'vitest';

import { canRecordVisit, pickSkippedOptions, visitBlockReason, type VisitTarget } from './rules';

const START = new Date('2026-11-01T01:00:00.000Z'); // 한국 시간 11/1 10:00
const at = (ms: number) => new Date(START.getTime() + ms);

function target(extra: Partial<VisitTarget> = {}): VisitTarget {
  return { status: 'confirmed', visitResult: null, startAt: START, ...extra };
}

describe('visitBlockReason', () => {
  it('예약됨이고 시작 시각이 되면 처리할 수 있다(딱 시작 시각 포함)', () => {
    expect(visitBlockReason(target(), at(0))).toBeNull();
    expect(visitBlockReason(target(), at(3 * 60 * 60 * 1000))).toBeNull();
  });

  it('시작 1ms 전이면 TOO_EARLY', () => {
    expect(visitBlockReason(target(), at(-1))).toBe('TOO_EARLY');
  });

  it('취소된 예약은 시작 전후 상관없이 NOT_RESERVED', () => {
    expect(visitBlockReason(target({ status: 'cancelled' }), at(60_000))).toBe('NOT_RESERVED');
    expect(visitBlockReason(target({ status: 'cancelled' }), at(-60_000))).toBe('NOT_RESERVED');
  });

  it('이용 완료이거나 방문 결과가 있으면 ALREADY_RECORDED', () => {
    expect(
      visitBlockReason(target({ status: 'completed', visitResult: 'visited' }), at(60_000)),
    ).toBe('ALREADY_RECORDED');
    expect(visitBlockReason(target({ status: 'completed' }), at(60_000))).toBe('ALREADY_RECORDED');
    expect(visitBlockReason(target({ visitResult: 'no_show' }), at(60_000))).toBe(
      'ALREADY_RECORDED',
    );
  });
});

describe('canRecordVisit', () => {
  it('처리할 수 있을 때만 true', () => {
    expect(canRecordVisit(target(), at(0))).toBe(true);
    expect(canRecordVisit(target(), at(-1))).toBe(false);
    expect(canRecordVisit(target({ status: 'cancelled' }), at(0))).toBe(false);
    expect(canRecordVisit(target({ status: 'completed', visitResult: 'visited' }), at(0))).toBe(
      false,
    );
  });
});

describe('pickSkippedOptions (S-111 ②, #659)', () => {
  // 손님이 고른 옵션: 기장 하나(묶음)와 클리닉. 판매가 40,000원 + 옵션 15,000원, 쿠폰 없이 55,000원 결제
  const LONG = { id: 'opt-long', name: '기장 추가(어깨 아래)', amount: 5_000, group: '기장' };
  const CLINIC = { id: 'opt-clinic', name: '클리닉', amount: 10_000 };
  const base = {
    result: 'visited' as const,
    orderOptions: [LONG, CLINIC],
    skippedOptionIds: ['opt-clinic'],
    paidAmount: 55_000,
    refundedAmount: 0,
  };

  it('뺀 옵션 id(주문에 적힌 순서)·금액 합, 돌려줄 금액은 뺀 옵션 금액', () => {
    expect(pickSkippedOptions({ ...base, skippedOptionIds: ['opt-clinic', 'opt-long'] })).toEqual({
      optionIds: ['opt-long', 'opt-clinic'],
      optionNames: ['기장 추가(어깨 아래)', '클리닉'],
      optionsAmount: 15_000,
      refundAmount: 15_000,
    });
  });

  it('빼지 않으면 모두 비고 0(노쇼도 된다)', () => {
    const none = { optionIds: [], optionNames: [], optionsAmount: 0, refundAmount: 0 };
    expect(pickSkippedOptions({ ...base, skippedOptionIds: [] })).toEqual(none);
    expect(pickSkippedOptions({ ...base, result: 'no_show', skippedOptionIds: [] })).toEqual(none);
  });

  it('🟡 노쇼에는 옵션을 뺄 수 없다', () => {
    expect(pickSkippedOptions({ ...base, result: 'no_show' })).toBeNull();
  });

  it('손님이 고르지 않은 옵션이나 같은 id 두 번은 뺄 수 없다', () => {
    expect(pickSkippedOptions({ ...base, skippedOptionIds: ['opt-parts'] })).toBeNull();
    expect(pickSkippedOptions({ ...base, skippedOptionIds: ['opt-long', 'opt-long'] })).toBeNull();
    expect(pickSkippedOptions({ ...base, orderOptions: [] })).toBeNull();
  });

  it('🟡 돌려줄 금액은 아직 돌려주지 않은 결제액까지만(쿠폰으로 결제액이 작을 때)', () => {
    // 판매가 2,000원 + 옵션 15,000원, 쿠폰 3,000원 → 14,000원 결제. 옵션을 모두 빼도 낸 돈 14,000원까지만
    const coupon = { ...base, skippedOptionIds: ['opt-long', 'opt-clinic'], paidAmount: 14_000 };
    expect(pickSkippedOptions(coupon)).toEqual({
      optionIds: ['opt-long', 'opt-clinic'],
      optionNames: ['기장 추가(어깨 아래)', '클리닉'],
      optionsAmount: 15_000,
      refundAmount: 14_000,
    });
    // 이미 돌려준 금액이 있으면 그만큼 줄고, 다 돌려줬으면 0(음수가 되지 않는다)
    expect(pickSkippedOptions({ ...coupon, refundedAmount: 5_000 })?.refundAmount).toBe(9_000);
    expect(pickSkippedOptions({ ...coupon, refundedAmount: 20_000 })?.refundAmount).toBe(0);
    // 결제액이 뺀 옵션 금액과 같으면 그대로
    expect(pickSkippedOptions({ ...coupon, paidAmount: 15_000 })?.refundAmount).toBe(15_000);
  });
});
