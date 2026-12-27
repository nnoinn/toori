import { describe, expect, it } from 'vitest';

import { type ListItem, listItemKey } from '@/features/map/slot-list/types';

import { appendShopSlots, replaceFirstPage, type ShopSlotPages } from './shop-slot-pages';

// 샵 프로필 [더 보기](#1012 손-2): 이어 붙이기와, 서버가 첫 쪽을 새로 보냈을 때([팔로우]를 누른 뒤 등) 펼친 매물 지키기
const slot = (id: number, menuName = '커트'): ListItem => ({
  kind: 'slot',
  slotId: String(id),
  shopId: 'shop',
  shopName: '테스트 미용실',
  category: '미용실',
  menuName,
  designerName: null,
  startAt: '2026-12-26T05:00:00.000Z',
  listPrice: 20000,
  salePrice: 14000,
  discountRate: 30,
  imageUrl: null,
  distanceMeters: null,
  badges: [],
});
/** from번부터 to번까지 */
const slots = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, index) => slot(from + index));
const pages = (
  items: ListItem[],
  nextCursor: string | null,
  serverNow = '첫 시각',
): ShopSlotPages => ({ items, nextCursor, serverNow });
const ids = (value: ShopSlotPages) =>
  value.items.map((item) => Number(listItemKey(item).replace('slot:', '')));
const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, index) => from + index);

describe('appendShopSlots', () => {
  it('받은 쪽을 뒤에 붙이고, 커서와 서버 시각을 새것으로 바꾼다', () => {
    const next = appendShopSlots(
      pages(slots(1, 20), 'a'),
      'a',
      pages(slots(21, 25), null, '새 시각'),
    );
    expect(ids(next)).toEqual(range(1, 25));
    expect(next).toMatchObject({ nextCursor: null, serverNow: '새 시각' });
  });

  it('이미 펼친 매물이 다음 쪽에 또 와도 한 번만 보인다', () => {
    const next = appendShopSlots(pages(slots(1, 20), 'a'), 'a', pages(slots(20, 22), null));
    expect(ids(next)).toEqual(range(1, 22));
  });

  it('받는 사이 목록이 바뀌었으면 붙이지 않는다', () => {
    const now = pages(slots(1, 20), 'b');
    expect(appendShopSlots(now, 'a', pages(slots(21, 40), 'c'))).toBe(now);
  });
});

describe('replaceFirstPage', () => {
  const opened = pages(slots(1, 45), 'c');

  it('앞쪽은 새 값으로 바꾸고 펼쳐 둔 뒤쪽과 커서는 그대로 둔다', () => {
    const next = replaceFirstPage(
      opened,
      pages([slot(1, '바뀐 이름'), ...slots(2, 20)], 'a', '새 시각'),
    );
    expect(ids(next)).toEqual(range(1, 45));
    expect(next.items[0]).toMatchObject({ menuName: '바뀐 이름' });
    expect(next).toMatchObject({ nextCursor: 'c', serverNow: '새 시각' });
  });

  it('그사이 앞쪽 매물이 팔렸으면 그 매물만 빠진다', () => {
    // 3번이 팔려서 새 첫 쪽은 21번까지다
    const next = replaceFirstPage(opened, pages([...slots(1, 2), ...slots(4, 21)], 'a'));
    expect(ids(next)).toEqual([1, 2, ...range(4, 45)]);
  });

  it('그사이 앞쪽에 새 매물이 올라왔으면 끼워 넣고, 밀려난 매물도 남는다', () => {
    // 100번이 새로 올라와서 새 첫 쪽은 19번까지다
    const next = replaceFirstPage(opened, pages([slot(1), slot(100), ...slots(2, 19)], 'a'));
    expect(ids(next)).toEqual([1, 100, ...range(2, 45)]);
  });

  it('이제 한 쪽뿐이면 새 첫 쪽만 보인다', () => {
    const first = pages(slots(1, 5), null);
    expect(replaceFirstPage(opened, first)).toBe(first);
  });

  it('더 펼치지 않았거나, 이을 자리를 찾지 못하면 새 첫 쪽부터 본다', () => {
    const first = pages(slots(2, 21), 'a');
    expect(replaceFirstPage(pages(slots(1, 20), 'a'), first)).toBe(first);
    const unknown = pages([...slots(1, 19), slot(100)], 'a');
    expect(replaceFirstPage(opened, unknown)).toBe(unknown);
  });
});
