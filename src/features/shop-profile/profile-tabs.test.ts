import { describe, expect, it } from 'vitest';

import { shopProfileTabs } from './profile-tabs';

describe('샵 프로필 탭 줄 (C-309, C-312)', () => {
  it('보이는 디자이너가 있으면 지금 매물 다음에 디자이너 탭을 둔다', () => {
    expect(shopProfileTabs(true).map((tab) => [tab.id, tab.label])).toEqual([
      ['shop-slots', '지금 매물'],
      ['shop-designers', '디자이너'],
      ['shop-menus', '메뉴'],
      ['shop-about', '샵 정보'],
      ['shop-location', '위치'],
    ]);
  });

  it('다시 불러도 같은 줄(같은 배열)을 준다. 원장님 미리보기가 입력마다 다시 그려도 탭이 스크롤 따라가기를 새로 걸지 않게', () => {
    expect(shopProfileTabs(true)).toBe(shopProfileTabs(true));
    expect(shopProfileTabs(false)).toBe(shopProfileTabs(false));
  });

  it('디자이너가 없는 샵은 디자이너 탭이 없다', () => {
    expect(shopProfileTabs(false).map((tab) => tab.label)).toEqual([
      '지금 매물',
      '메뉴',
      '샵 정보',
      '위치',
    ]);
  });
});
