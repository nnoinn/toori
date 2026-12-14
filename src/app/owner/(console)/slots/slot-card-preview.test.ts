import { describe, expect, it } from 'vitest';

import { slotCardPreview, type SlotPreviewInput } from './slot-card-preview';

// 화면을 연 서버 시각
const now = new Date('2026-12-11T10:00:00+09:00');
const shop = { shopName: '샘플 헤어', category: '미용실', imageUrl: null };
const menu = { name: '여성 커트', listPrice: 25000, designerName: '민지' };

function input(overrides: Partial<SlotPreviewInput> = {}): SlotPreviewInput {
  return {
    shop,
    menu,
    start: new Date('2026-12-12T14:00:00+09:00'),
    discountRate: 30,
    now,
    ...overrides,
  };
}

describe('매물 화면 손님 카드 미리보기 (#839 ①)', () => {
  it('서비스·시간·할인율 중 하나라도 고르지 않았으면 카드 없이 안내만 보여 준다', () => {
    expect(slotCardPreview(input({ menu: null }))).toBeNull();
    expect(slotCardPreview(input({ start: null }))).toBeNull();
    expect(slotCardPreview(input({ discountRate: null }))).toBeNull();
  });

  it('손님 목록과 같은 목록 모양 카드에 지금 고른 값을 넣는다. 누를 곳(링크)·거리·관심 하트는 없다', () => {
    expect(slotCardPreview(input())).toEqual({
      layout: 'list',
      imageUrl: null,
      shopName: '샘플 헤어',
      category: '미용실',
      menuName: '여성 커트',
      designerName: '민지',
      startAt: '2026-12-12T05:00:00.000Z',
      serverNow: '2026-12-11T01:00:00.000Z',
      listPrice: 25000,
      salePrice: 17500,
      discountRate: 30,
      badges: [],
    });
  });

  it('판매가는 정가 × (1 − 할인율)을 그대로 쓰고 100원 단위로 올리지 않는다(S-203)', () => {
    const card = slotCardPreview(input({ menu: { ...menu, listPrice: 33500 }, discountRate: 30 }));
    expect(card?.salePrice).toBe(23450);
  });

  it('배지는 손님 목록과 같다: 시작까지 6시간 미만이면 환불 불가·임박, 딱 6시간이면 없다', () => {
    const at = (minutes: number) => new Date(now.getTime() + minutes * 60_000);
    expect(slotCardPreview(input({ start: at(6 * 60 - 1) }))?.badges).toEqual([
      'nonRefundable',
      'imminent',
    ]);
    expect(slotCardPreview(input({ start: at(6 * 60) }))?.badges).toEqual([]);
  });
});
