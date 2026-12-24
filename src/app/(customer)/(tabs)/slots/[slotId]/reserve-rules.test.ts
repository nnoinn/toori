import { describe, expect, it } from 'vitest';

import { reserveAction } from './reserve-rules';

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
});
