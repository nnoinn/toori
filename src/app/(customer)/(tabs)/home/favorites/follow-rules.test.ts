import { describe, expect, it } from 'vitest';

import { FOLLOW_LABEL, followButtonView } from './follow-rules';

// 샵 팔로우 버튼(C-211): 샵은 '팔로우', 매물은 '관심'으로 이름을 나눴다(12/19 회의, #932)

describe('followButtonView', () => {
  it('글자는 팔로우 전에도 팔로우하는 중에도 [팔로우]이고, 상태는 앞 아이콘(+ / ✓)과 눌림 표시로만 알린다 (12/23 nnoinn)', () => {
    expect(followButtonView(false)).toEqual({ label: '팔로우', icon: 'plus', pressed: false });
    expect(followButtonView(true)).toEqual({ label: '팔로우', icon: 'check', pressed: true });
  });

  it("버튼 글자는 매물의 '관심'과 다른 이름이다", () => {
    expect(FOLLOW_LABEL.includes('관심')).toBe(false);
  });
});
