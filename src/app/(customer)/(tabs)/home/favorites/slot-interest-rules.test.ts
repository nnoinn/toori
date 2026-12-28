import { describe, expect, it } from 'vitest';

import {
  interestIdsFrom,
  interestKey,
  interestKeysFrom,
  SLOT_INTEREST_SAVE_FAILED,
  slotInterestFailureStep,
  slotInterestHeartLabel,
  withSlotInterest,
} from './slot-interest-rules';

// 관심 매물 하트(C-211)의 화면 규칙: 켜고 끄기, 실패 뒤 할 일, 카드 하트 이름

describe('withSlotInterest', () => {
  it('켜면 더하고 끄면 빼며, 원래 모음은 그대로 둔다', () => {
    const before = new Set(['a']);
    const on = withSlotInterest(before, 'b', true);
    expect([...on].sort()).toEqual(['a', 'b']);
    expect([...withSlotInterest(on, 'a', false)]).toEqual(['b']);
    expect([...before]).toEqual(['a']);
    // 이미 켠 것을 또 켜거나 없는 것을 꺼도 그대로
    expect([...withSlotInterest(before, 'a', true)]).toEqual(['a']);
    expect([...withSlotInterest(before, 'z', false)]).toEqual(['a']);
  });
});

describe('interestKey', () => {
  it('매물과 시간대는 같은 id라도 다른 열쇠다(목록 key와 같은 모양)', () => {
    expect(interestKey({ kind: 'slot', id: 'a' })).toBe('slot:a');
    expect(interestKey({ kind: 'window', id: 'a' })).toBe('window:a');
  });

  it('서버가 준 매물·시간대 id를 한 모음으로', () => {
    expect([...interestKeysFrom({ slotIds: ['a', 'b'], windowIds: ['a'] })].sort()).toEqual([
      'slot:a',
      'slot:b',
      'window:a',
    ]);
  });

  it('열쇠를 다시 매물·시간대 id로 나눈다([더 보기]가 서버에 묻는 값, #1012 손-4)', () => {
    expect(interestIdsFrom(['window:a', 'slot:b', 'slot:a'])).toEqual({
      slotIds: ['b', 'a'],
      windowIds: ['a'],
    });
    const ids = { slotIds: ['a', 'b'], windowIds: ['a'] };
    expect(interestIdsFrom([...interestKeysFrom(ids)])).toEqual(ids);
    expect(interestIdsFrom([])).toEqual({ slotIds: [], windowIds: [] });
  });
});

describe('slotInterestFailureStep', () => {
  it('로그인 안 함·원장님 모드는 고객 로그인, 고객 계정이 없으면 약관 동의로 보낸다', () => {
    expect(slotInterestFailureStep('UNAUTHENTICATED', '')).toEqual({ kind: 'login' });
    expect(slotInterestFailureStep('WRONG_MODE', '')).toEqual({ kind: 'login' });
    expect(slotInterestFailureStep('NO_CUSTOMER_ACCOUNT', '')).toEqual({ kind: 'join' });
  });

  it('그 밖에는 서버가 준 말을 띄우고, 말이 없으면 다시 시도 안내', () => {
    expect(
      slotInterestFailureStep('SLOT_NOT_FOUND', '지금은 관심 매물로 둘 수 없는 매물이에요'),
    ).toEqual({ kind: 'message', message: '지금은 관심 매물로 둘 수 없는 매물이에요' });
    expect(slotInterestFailureStep('SAVE_FAILED', '')).toEqual({
      kind: 'message',
      message: SLOT_INTEREST_SAVE_FAILED,
    });
    // 하트는 말이 있을 때만 안내를 띄우므로(if (message)), 다시 시도 안내가 빈 글자면 실패해도 아무 말 없이 되돌아간다
    expect(SLOT_INTEREST_SAVE_FAILED).toContain('다시 시도');
  });
});

describe('slotInterestHeartLabel', () => {
  it('카드마다 메뉴 이름을 붙여 어느 매물의 하트인지 알 수 있다(상세의 [관심 매물]과 이름이 겹치지 않는다)', () => {
    expect(slotInterestHeartLabel('여성 커트')).toBe('여성 커트 관심 매물');
    expect(slotInterestHeartLabel('여성 커트')).not.toBe('관심 매물');
  });
});
