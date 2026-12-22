import { describe, expect, it } from 'vitest';

import { FOLLOW_LABEL, FOLLOWING_LABEL, followButtonLabel } from './follow-rules';

// 샵 팔로우 버튼(C-211): 샵은 '팔로우', 매물은 '관심'으로 이름을 나눴다(12/19 회의, #932)

describe('followButtonLabel', () => {
  it("팔로우하지 않았으면 [팔로우], 팔로우하고 있으면 [팔로우 중]이다(매물의 '관심'과 다른 이름)", () => {
    expect(followButtonLabel(false)).toBe('팔로우');
    expect(followButtonLabel(true)).toBe('팔로우 중');
    expect([FOLLOW_LABEL, FOLLOWING_LABEL].some((label) => label.includes('관심'))).toBe(false);
  });
});
