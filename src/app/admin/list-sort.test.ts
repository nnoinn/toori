import { describe, expect, it } from 'vitest';

import { nextSort, type SortRule, sortValue, toListSort } from './list-sort';

const RULE = {
  columns: { shop: 'asc', amount: 'desc' },
  initial: { column: 'amount', direction: 'desc' },
} satisfies SortRule<'shop' | 'amount'>;

describe('운영자 목록의 표 제목 정렬 (#1075)', () => {
  it('주소 값을 열과 순서로 읽고, 다시 같은 값으로 적는다', () => {
    for (const value of ['shop_asc', 'shop_desc', 'amount_asc', 'amount_desc']) {
      expect(sortValue(toListSort(value, RULE))).toBe(value);
    }
  });

  it('정렬이 없거나 이 목록에 없는 열·순서면 처음 정렬이다', () => {
    for (const value of [undefined, '', 'latest', 'shop', 'shop_up', 'price_asc', 'shop_asc_x']) {
      expect(toListSort(value, RULE), String(value)).toEqual(RULE.initial);
    }
  });

  it('다른 열을 누르면 그 열의 처음 순서이고, 같은 열을 다시 누르면 순서가 뒤집힌다', () => {
    const shop = nextSort(RULE, RULE.initial, 'shop');
    expect(shop).toEqual({ column: 'shop', direction: 'asc' });
    expect(nextSort(RULE, shop, 'shop')).toEqual({ column: 'shop', direction: 'desc' });
    // 앞에서 보던 열의 순서는 상관없다
    for (const direction of ['asc', 'desc'] as const) {
      expect(nextSort(RULE, { column: 'amount', direction }, 'shop')).toEqual(shop);
      expect(nextSort(RULE, { column: 'shop', direction }, 'amount')).toEqual(RULE.initial);
    }
    expect(nextSort(RULE, RULE.initial, 'amount')).toEqual({ column: 'amount', direction: 'asc' });
  });
});
