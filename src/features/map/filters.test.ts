import { describe, expect, it } from 'vitest';

import {
  QUICK_MIN_DISCOUNT,
  toggleQuickDiscount,
  applyFiltersToSearch,
  countActiveFilters,
  EMPTY_FILTERS,
  parseFilters,
  MIN_DISCOUNT_OPTIONS,
  searchToParams,
  selectCategory,
  selectMinDiscount,
  setPriceRange,
  toggleService,
  toggleTime,
  type HomeFilters,
} from './filters';
import { ANY_PRICE } from './price-range';

const hair = (patch: Partial<HomeFilters> = {}): HomeFilters => ({
  ...EMPTY_FILTERS,
  category: 'hair',
  ...patch,
});

describe('searchToParams', () => {
  it('주소창 글자를 화면이 받는 주소창 값과 같은 모양으로 바꾼다(같은 이름이 여러 번이면 배열)', () => {
    expect(searchToParams('')).toEqual({});
    expect(searchToParams('category=hair&time=morning&time=evening&q=%ED%8E%8C')).toEqual({
      category: 'hair',
      time: ['morning', 'evening'],
      q: '펌',
    });
  });
});

describe('parseFilters', () => {
  it('값이 없으면 전체', () => {
    expect(parseFilters({})).toEqual(EMPTY_FILTERS);
  });

  it('업종과 그 업종의 서비스 종류를 읽는다', () => {
    expect(parseFilters({ category: 'hair', service: ['cut', 'perm'] })).toEqual(
      hair({ services: ['cut', 'perm'] }),
    );
  });

  it('목록에 없는 업종이면 업종·서비스 종류는 전체로 본다', () => {
    expect(parseFilters({ category: 'spa', service: 'cut' })).toEqual(EMPTY_FILTERS);
  });

  it('업종 없이 서비스 종류만 있으면 버린다', () => {
    expect(parseFilters({ service: 'cut' })).toEqual(EMPTY_FILTERS);
  });

  it('고른 업종에 없는 서비스 종류와 중복은 버린다', () => {
    expect(
      parseFilters({ category: 'nail_lash', service: ['cut', 'gel_nail', 'gel_nail'] }).services,
    ).toEqual(['gel_nail']);
  });

  it('시간대·할인율은 업종과 상관없이 정책 선택지에 있는 것만 읽는다', () => {
    expect(
      parseFilters({
        time: ['evening', 'night'],
        discount: ['30', '50', '35', 'abc', '30'],
      }),
    ).toEqual({
      ...EMPTY_FILTERS,
      times: ['evening'],
      minDiscount: 30,
    });
  });

  it('가격은 적은 범위를 읽는다. 모양이 틀리면 제한이 없다(C-206, 12/19 회의)', () => {
    expect(parseFilters({ price: '20000-50000' })).toEqual({
      ...EMPTY_FILTERS,
      price: { min: 20000, max: 50000 },
    });
    expect(parseFilters({ price: '50000-20000' })).toEqual(EMPTY_FILTERS);
  });

  it('버튼으로 고르던 때의 가격 주소도 열린다', () => {
    expect(parseFilters({ price: '30k_50k' }).price).toEqual({ min: 30000, max: 50000 });
    expect(parseFilters({ price: ['30k_50k', 'under_30k'] }).price).toEqual({
      min: null,
      max: 50000,
    });
  });

  it('할인율은 숫자만 있는 값만 읽는다. 앞뒤에 다른 글자가 붙으면 버린다', () => {
    expect(parseFilters({ discount: [' 30', '30 ', '20'] }).minDiscount).toBe(20);
  });
});

describe('applyFiltersToSearch', () => {
  it('필터를 주소창 값으로 바꾸고 다른 값은 그대로 둔다', () => {
    const next = applyFiltersToSearch(
      new URLSearchParams('sort=near&service=old&price=30k_50k&price=50k_100k'),
      hair({
        services: ['cut', 'color'],
        price: { min: 50000, max: 100000 },
        times: ['morning'],
        minDiscount: 40,
      }),
    );
    expect(next.toString()).toBe(
      'sort=near&category=hair&service=cut&service=color&price=50000-100000&time=morning&discount=40',
    );
  });

  it('전체로 돌리면 필터 값을 모두 지운다', () => {
    expect(
      applyFiltersToSearch(
        new URLSearchParams('category=hair&service=cut&price=-30000&time=evening&discount=10'),
        EMPTY_FILTERS,
      ).toString(),
    ).toBe('');
  });

  it('쓰고 다시 읽으면 같은 값이 된다', () => {
    const filters: HomeFilters = {
      ...EMPTY_FILTERS,
      category: 'nail_lash',
      services: ['lash_perm'],
      price: { min: 100000, max: null },
      times: ['afternoon', 'evening'],
      minDiscount: 20,
    };
    const search = applyFiltersToSearch(new URLSearchParams(), filters);
    const params = Object.fromEntries(
      ['category', 'service', 'price', 'time', 'discount'].map((key) => [key, search.getAll(key)]),
    );
    expect(parseFilters(params)).toEqual(filters);
  });
});

describe('선택 바꾸기', () => {
  it('업종을 바꾸면 서비스 종류만 비우고 나머지 선택은 그대로', () => {
    expect(
      selectCategory(
        hair({ services: ['cut'], price: { min: null, max: 30000 }, minDiscount: 30 }),
        'nail_lash',
      ),
    ).toEqual({
      ...EMPTY_FILTERS,
      category: 'nail_lash',
      price: { min: null, max: 30000 },
      minDiscount: 30,
    });
  });

  it('같은 업종을 다시 고르면 그대로', () => {
    const filters = hair({ services: ['cut'] });
    expect(selectCategory(filters, 'hair')).toBe(filters);
  });

  it('버튼은 눌러서 켜고 끈다', () => {
    const on = toggleService(hair(), 'perm');
    expect(on.services).toEqual(['perm']);
    expect(toggleService(on, 'perm').services).toEqual([]);
    // 여러 개를 골랐으면 누른 것만 끈다
    expect(toggleService(toggleService(on, 'cut'), 'perm').services).toEqual(['cut']);
    expect(toggleTime(EMPTY_FILTERS, 'morning').times).toEqual(['morning']);
    expect(selectMinDiscount(EMPTY_FILTERS, 30).minDiscount).toBe(30);
    expect(selectMinDiscount(selectMinDiscount(EMPTY_FILTERS, 30), null).minDiscount).toBeNull();
  });

  it('가격을 적으면 가격만 바뀌고, 지우면 제한이 없다', () => {
    const picked = hair({ times: ['morning'] });
    const priced = setPriceRange(picked, { min: 20000, max: null });
    expect(priced).toEqual({ ...picked, price: { min: 20000, max: null } });
    expect(setPriceRange(priced, ANY_PRICE)).toEqual(picked);
  });

  it('고른 개수는 업종 1 + 고른 버튼 수 + 가격 1', () => {
    expect(countActiveFilters(EMPTY_FILTERS)).toBe(0);
    expect(
      countActiveFilters(
        hair({
          services: ['cut', 'perm'],
          price: { min: null, max: 30000 },
          times: ['evening'],
          minDiscount: 10,
        }),
      ),
    ).toBe(6);
  });

  it('가격은 두 칸을 다 적어도 1개로 센다', () => {
    expect(countActiveFilters({ ...EMPTY_FILTERS, price: { min: 20000, max: 50000 } })).toBe(1);
    expect(countActiveFilters({ ...EMPTY_FILTERS, price: { min: 20000, max: null } })).toBe(1);
  });
});

describe('할인율 "N% 이상"', () => {
  it('선택지는 정책값에서 만들고, 가장 큰 값만 "이상"을 붙이지 않는다', () => {
    expect(MIN_DISCOUNT_OPTIONS.map((option) => option.label)).toEqual([
      '10% 이상',
      '20% 이상',
      '30% 이상',
      '40% 이상',
      '50%',
    ]);
  });

  it('주소에는 하나만 쓴다(여러 개가 와도 첫 번째 맞는 값)', () => {
    expect(parseFilters({ discount: ['35', '20', '40'] }).minDiscount).toBe(20);
    expect(parseFilters({ discount: 'abc' }).minDiscount).toBeNull();
    expect(
      applyFiltersToSearch(new URLSearchParams('discount=10&discount=20'), {
        ...EMPTY_FILTERS,
        minDiscount: 30,
      }).getAll('discount'),
    ).toEqual(['30']);
  });

  it('할인율을 고르면 필터 개수는 1만 늘어난다', () => {
    expect(countActiveFilters({ ...EMPTY_FILTERS, minDiscount: 30 })).toBe(1);
  });
});

describe('빠른 고르기 칩 "30% 이상"(11/18 정찬형)', () => {
  it('할인율 선택지(정책값) 중 하나다', () => {
    expect(QUICK_MIN_DISCOUNT).toBe(30);
    expect(MIN_DISCOUNT_OPTIONS.map((option) => option.rate)).toContain(QUICK_MIN_DISCOUNT);
  });

  it('누르면 30% 이상, 다시 누르면 전체. 다른 필터는 그대로', () => {
    const base = { ...EMPTY_FILTERS, category: 'hair' as const };
    const on = toggleQuickDiscount(base);
    expect(on).toEqual({ ...base, minDiscount: 30 });
    expect(toggleQuickDiscount(on)).toEqual({ ...base, minDiscount: null });
  });

  it('필터에서 다른 할인율(40% 이상)을 골라 둔 상태면 30% 이상으로 바꾼다', () => {
    expect(toggleQuickDiscount({ ...EMPTY_FILTERS, minDiscount: 40 }).minDiscount).toBe(30);
  });
});
