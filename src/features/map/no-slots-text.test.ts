import { describe, expect, it } from 'vitest';

import { noSlotsText } from './no-slots-text';

// 3-1 점검 29번: 빈 화면에는 왜 비었는지와 다음에 할 일이 맞게 보여야 한다
describe('매물이 하나도 없을 때의 안내 (C-208)', () => {
  it.each(['region', 'map'] as const)(
    '%s: 필터를 골라서 비었으면 필터 때문이라고 말한다. 동네에 매물이 없다고 하지 않는다',
    (place) => {
      const { title, description } = noSlotsText({ place, filtered: true });
      expect(title).toContain('고른 필터에 맞는 매물이');
      expect(title).not.toContain('지금 올라온 매물이 없어요');
      expect(description).toContain('필터를 바꾸거나');
    },
  );

  it.each([
    ['region', '이 동네에'],
    ['map', '이 지역에'],
  ] as const)(
    '%s: 필터가 없으면 올라온 매물이 없다고 말하고, 고르지 않은 필터를 바꾸라고 하지 않는다',
    (place, where) => {
      const { title, description } = noSlotsText({ place, filtered: false });
      expect(title).toBe(`${where} 지금 올라온 매물이 없어요`);
      expect(description).not.toContain('필터');
    },
  );

  it('검색 중이면 검색어에 맞는 매물이 없다고 말하고, 필터는 골랐을 때만 말한다', () => {
    const found = (filtered: boolean) => noSlotsText({ place: 'region', keyword: '펌', filtered });
    expect(found(false).title).toBe("'펌'에 맞는 매물이 없어요");
    expect(found(false).description).not.toContain('필터');
    expect(found(true).title).toBe("'펌'에 맞는 매물이 없어요");
    expect(found(true).description).toContain('필터를 바꿔');
  });
});
