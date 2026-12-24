import { describe, expect, it } from 'vitest';

import { slotChanges } from './slot-changes';

const slot = {
  menuId: 'menu-a',
  serviceType: 'cut' as const,
  menuName: '커트',
  menuDescription: null,
  listPrice: 20_000,
  durationMinutes: 60,
  designerName: null,
  designerId: null,
  extraOptions: [{ id: 'opt-long', name: '기장 추가', amount: 10_000 }],
  discountRate: 30 as const,
  salePrice: 14_000,
  newCustomerOnly: false,
  startAt: new Date('2026-11-01T05:00:00Z'),
  endAt: new Date('2026-11-01T06:00:00Z'),
};

describe('slotChanges: 매물 수정에서 바뀐 칸 (MEMBER-18)', () => {
  it('같은 값으로 저장하면 빈 목록이다(시각과 옵션은 값으로 비교한다)', () => {
    const same = {
      ...slot,
      startAt: new Date(slot.startAt),
      extraOptions: [{ amount: 10_000, name: '기장 추가', id: 'opt-long' }],
    };
    expect(slotChanges(slot, same)).toEqual([]);
  });

  it('바꾼 칸만 화면 순서대로 준다. 끝 시각과 할인가는 따로 적지 않는다', () => {
    expect(
      slotChanges(slot, {
        ...slot,
        startAt: new Date('2026-11-01T06:00:00Z'),
        endAt: new Date('2026-11-01T07:00:00Z'),
        discountRate: 40,
        salePrice: 12_000,
      }),
    ).toEqual(['startAt', 'discountRate']);
    expect(slotChanges(slot, { ...slot, newCustomerOnly: true })).toEqual(['newCustomerOnly']);
  });

  it('메뉴를 바꾸지 않아도 그사이 고친 메뉴 값을 다시 복사했으면 menu다', () => {
    expect(slotChanges(slot, { ...slot, menuId: 'menu-b' })).toEqual(['menu']);
    expect(slotChanges(slot, { ...slot, listPrice: 25_000, salePrice: 17_500 })).toEqual(['menu']);
    expect(slotChanges(slot, { ...slot, extraOptions: [] })).toEqual(['menu']);
  });
});
