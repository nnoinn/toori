// 숨기기 창에서 고르기를 보여 줄지와, 고른 값 확인(S-414, DESIGNER-03)

import { expect, it } from 'vitest';

import { type DesignerHideCounts, hasUnsoldListings, isHideListings } from './hide';

const none: DesignerHideCounts = {
  menus: 2,
  closedSlots: 0,
  closedWindows: 0,
  trimmedWindows: 0,
  holdingSlots: 1,
  reserved: 3,
};

it('마감할 매물·시간대가 하나라도 있을 때만 [모두 마감]·[그대로 두기]를 고른다', () => {
  // 메뉴·결제 중·예약만 있으면 고를 것이 없다
  expect(hasUnsoldListings(none)).toBe(false);
  expect(hasUnsoldListings({ ...none, closedSlots: 1 })).toBe(true);
  expect(hasUnsoldListings({ ...none, closedWindows: 1 })).toBe(true);
  expect(hasUnsoldListings({ ...none, trimmedWindows: 1 })).toBe(true);
});

it('고른 값은 close와 keep만 받는다', () => {
  expect([isHideListings('close'), isHideListings('keep')]).toEqual([true, true]);
  for (const wrong of ['', 'CLOSE', null, undefined, true, ['close']]) {
    expect(isHideListings(wrong)).toBe(false);
  }
});
