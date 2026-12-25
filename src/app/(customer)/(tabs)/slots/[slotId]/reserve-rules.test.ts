import { describe, expect, it } from 'vitest';

import { BOOKING_CLOSE_MINUTES, NON_REFUNDABLE_WITHIN_HOURS } from '@/server/policy';

import { availabilityAt, nonRefundableAt, reserveAction } from './reserve-rules';

const PAUSED = '결제 점검 중이에요 · 04:00까지';
const UPCOMING = '곧 결제 점검을 시작해요 · 04:00까지';

describe('매물 상세 [예약하기] 자리 (C-404)', () => {
  it('예약할 수 있는 매물은 [예약하기]를 누를 수 있다', () => {
    expect(reserveAction('available', null)).toEqual({ kind: 'reserve', label: '예약하기' });
  });

  it('서비스 점검으로 새 홀딩을 막는 동안은 누를 수 없고 그 자리에 점검 문구를 그대로 보여 준다 (A-117, #919)', () => {
    expect(reserveAction('available', PAUSED)).toEqual({ kind: 'blocked', label: PAUSED });
    // 점검 시작 10분 전부터
    expect(reserveAction('available', UPCOMING)).toEqual({ kind: 'blocked', label: UPCOMING });
  });

  it('내가 결제 중인 매물의 [결제 이어서 하기]는 점검 중에도 막지 않는다', () => {
    expect(reserveAction('mine', PAUSED)).toEqual({ kind: 'continue', label: '결제 이어서 하기' });
    expect(reserveAction('mine', null)).toEqual({ kind: 'continue', label: '결제 이어서 하기' });
  });

  it('다른 고객이 결제 중이거나 예약할 수 없는 매물은 점검 중에도 그 이유를 보여 준다', () => {
    expect(reserveAction('onHold', PAUSED)).toEqual({
      kind: 'blocked',
      label: '다른 고객이 결제 중이에요',
    });
    expect(reserveAction('closed', PAUSED)).toEqual({
      kind: 'blocked',
      label: '예약할 수 없는 매물이에요',
    });
    expect(reserveAction('onHold', null)).toEqual({
      kind: 'blocked',
      label: '다른 고객이 결제 중이에요',
    });
  });

  it('시작 20분 전이 지난 매물은 누를 수 없고 그 이유를 보여 준다. 점검 중에도 같다 (HOLD-15, #931, 손 점검 30번)', () => {
    const blocked = { kind: 'blocked', label: '시작 20분 전까지만 예약할 수 있어요' };
    expect(reserveAction('tooSoon', null)).toEqual(blocked);
    expect(reserveAction('tooSoon', PAUSED)).toEqual(blocked);
  });
});

describe('상세를 열어 둔 사이 시간이 지나면 (손 점검 30번)', () => {
  const START = '2026-12-26T15:00:00+09:00';
  /** 시작까지 남은 시간(ms)으로 본 "지금" */
  const left = (ms: number) => new Date(Date.parse(START) - ms);
  const MINUTE = 60_000;
  const CLOSE = BOOKING_CLOSE_MINUTES * MINUTE;
  const SIX_HOURS = NON_REFUNDABLE_WITHIN_HOURS * 60 * MINUTE;

  it('예약할 수 있던 매물이 딱 20분 남은 순간부터 tooSoon, 시작 시각부터 closed', () => {
    expect(availabilityAt('available', START, left(CLOSE + 1))).toBe('available');
    expect(availabilityAt('available', START, left(CLOSE))).toBe('tooSoon');
    expect(availabilityAt('available', START, left(1))).toBe('tooSoon');
    expect(availabilityAt('available', START, left(0))).toBe('closed');
    // 20분 안에 처음 연 매물도 시작 시각이 지나면 closed
    expect(availabilityAt('tooSoon', START, left(1))).toBe('tooSoon');
    expect(availabilityAt('tooSoon', START, left(0))).toBe('closed');
  });

  it('내가 결제 중인 매물은 20분 안에도 이어서 결제할 수 있고, 다른 고객이 결제 중이거나 끝난 매물은 그대로다', () => {
    for (const availability of ['mine', 'onHold', 'closed'] as const) {
      expect(availabilityAt(availability, START, left(CLOSE))).toBe(availability);
      expect(availabilityAt(availability, START, left(0))).toBe(availability);
    }
  });

  it('6시간 안으로 들어오면 그때부터 환불 불가(딱 6시간은 아니다, C-308)', () => {
    for (const availability of ['available', 'onHold', 'mine'] as const) {
      expect(nonRefundableAt(availability, START, left(SIX_HOURS))).toBe(false);
      expect(nonRefundableAt(availability, START, left(SIX_HOURS - 1))).toBe(true);
    }
  });

  it('예약할 수 없게 된 매물에는 환불 불가를 붙이지 않는다', () => {
    expect(nonRefundableAt('closed', START, left(60 * MINUTE))).toBe(false);
    expect(nonRefundableAt('available', START, left(CLOSE))).toBe(false);
    expect(nonRefundableAt('tooSoon', START, left(MINUTE))).toBe(false);
  });
});
