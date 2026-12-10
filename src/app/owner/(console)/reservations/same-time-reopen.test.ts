// 원장님 사정 취소 뒤 [다시 열기] 문구 (S-110, SAME-05·07, #787)

import { describe, expect, it } from 'vitest';

import { reopenDoneText, reopenQuestion } from './same-time-reopen';

const ONLY_WHEN_FREE = '그 시간에 다른 손님을 받을 수 있을 때만 열어 주세요.';

describe('reopenQuestion: 다시 열지 묻는 문구', () => {
  it('같이 마감된 한 시술 매물이 있으면 그 수를 묻는다', () => {
    expect(reopenQuestion({ slotCount: 2, windowCount: 0 })).toEqual([
      '이 예약 때문에 같이 마감된 매물 2개를 다시 열까요?',
      ONLY_WHEN_FREE,
    ]);
  });

  it('막힌 시간대도 있으면 같이 풀린다고 덧붙인다', () => {
    expect(reopenQuestion({ slotCount: 1, windowCount: 3 })).toEqual([
      '이 예약 때문에 같이 마감된 매물 1개를 다시 열까요?',
      '시간대 매물 3개에서 막아 둔 이 시간도 같이 풀려요.',
      ONLY_WHEN_FREE,
    ]);
  });

  it('막힌 시간대만 있으면 그 시간을 다시 열지 묻는다', () => {
    expect(reopenQuestion({ slotCount: 0, windowCount: 1 })).toEqual([
      '시간대 매물 1개에서 막아 둔 이 시간을 다시 열까요?',
      ONLY_WHEN_FREE,
    ]);
  });
});

describe('reopenDoneText: 다시 연 결과', () => {
  it('서버가 실제로 연 매물 수와 풀린 시간대 수를 보여 준다', () => {
    expect(reopenDoneText({ slotCount: 2, windowCount: 0 })).toBe('매물 2개를 다시 열었어요.');
    expect(reopenDoneText({ slotCount: 1, windowCount: 2 })).toBe(
      '매물 1개를 다시 열었어요. 시간대 매물 2개에서 막아 둔 시간도 풀었어요.',
    );
    expect(reopenDoneText({ slotCount: 0, windowCount: 1 })).toBe(
      '시간대 매물 1개에서 막아 둔 시간도 풀었어요.',
    );
  });

  it('그사이 다시 열 매물이 없어졌어도(0개) 열었다고만 알린다', () => {
    expect(reopenDoneText({ slotCount: 0, windowCount: 0 })).toBe('다시 열었어요.');
  });
});
