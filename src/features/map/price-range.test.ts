import { describe, expect, it } from 'vitest';

import {
  ANY_PRICE,
  hasPriceRange,
  inPriceRange,
  isPriceRangeReversed,
  parsePriceParam,
  priceParam,
  priceRangeLabel,
} from './price-range';

// 가격 직접 적기(C-206, 12/19 회의): 최저가·최고가를 적고, 적은 값도 포함한다. 비우면 제한이 없다

describe('범위 안인지', () => {
  it('적은 값도 포함한다(50,000원을 적으면 50,000원도 보인다)', () => {
    const range = { min: 20000, max: 50000 };
    expect(inPriceRange(20000, range)).toBe(true);
    expect(inPriceRange(35000, range)).toBe(true);
    expect(inPriceRange(50000, range)).toBe(true);
    expect(inPriceRange(19999, range)).toBe(false);
    expect(inPriceRange(50001, range)).toBe(false);
  });

  it('비운 쪽은 제한이 없다', () => {
    expect(inPriceRange(1, { min: null, max: 30000 })).toBe(true);
    expect(inPriceRange(30001, { min: null, max: 30000 })).toBe(false);
    expect(inPriceRange(900000, { min: 30000, max: null })).toBe(true);
    expect(inPriceRange(29999, { min: 30000, max: null })).toBe(false);
    expect(inPriceRange(14000, ANY_PRICE)).toBe(true);
  });

  it('하나라도 적었으면 범위가 있다', () => {
    expect(hasPriceRange(ANY_PRICE)).toBe(false);
    expect(hasPriceRange({ min: 20000, max: null })).toBe(true);
    expect(hasPriceRange({ min: null, max: 20000 })).toBe(true);
  });
});

describe('최저가가 최고가보다 큰 범위', () => {
  it('더 클 때만 틀린 범위다. 같은 값과 한쪽만 적은 것은 괜찮다', () => {
    expect(isPriceRangeReversed({ min: 50000, max: 20000 })).toBe(true);
    expect(isPriceRangeReversed({ min: 30000, max: 30000 })).toBe(false);
    expect(isPriceRangeReversed({ min: 20000, max: 50000 })).toBe(false);
    expect(isPriceRangeReversed({ min: 50000, max: null })).toBe(false);
    expect(isPriceRangeReversed({ min: null, max: 20000 })).toBe(false);
  });
});

describe('짧은 글', () => {
  it('만 원 단위면 만으로 줄인다', () => {
    expect(priceRangeLabel({ min: 20000, max: 50000 })).toBe('2만~5만 원');
    expect(priceRangeLabel({ min: 20000, max: null })).toBe('2만 원 이상');
    expect(priceRangeLabel({ min: null, max: 30000 })).toBe('3만 원 이하');
    expect(priceRangeLabel({ min: 30000, max: 30000 })).toBe('3만 원');
  });

  it('만 원 단위가 아니면 원 단위로 쓴다. 한쪽만 아니어도 둘 다 원 단위다', () => {
    expect(priceRangeLabel({ min: 15000, max: 50000 })).toBe('15,000~50,000원');
    expect(priceRangeLabel({ min: 20000, max: 45000 })).toBe('20,000~45,000원');
    expect(priceRangeLabel({ min: 25000, max: null })).toBe('25,000원 이상');
    expect(priceRangeLabel({ min: null, max: 25000 })).toBe('25,000원 이하');
    expect(priceRangeLabel({ min: 23450, max: 23450 })).toBe('23,450원');
  });

  it('적지 않았으면 없다', () => {
    expect(priceRangeLabel(ANY_PRICE)).toBeNull();
  });
});

describe('주소창 값', () => {
  it('쓰고 다시 읽으면 같은 범위다', () => {
    for (const [range, param] of [
      [{ min: 20000, max: 50000 }, '20000-50000'],
      [{ min: 20000, max: null }, '20000-'],
      [{ min: null, max: 50000 }, '-50000'],
      [{ min: 30000, max: 30000 }, '30000-30000'],
      [{ min: null, max: 9999999 }, '-9999999'],
    ] as const) {
      expect(priceParam(range)).toBe(param);
      expect(parsePriceParam([param])).toEqual(range);
    }
  });

  it('범위가 없으면 주소에 쓰지 않는다', () => {
    expect(priceParam(ANY_PRICE)).toBeNull();
  });

  it('0은 제한이 없는 것과 같다', () => {
    expect(parsePriceParam(['0-50000'])).toEqual({ min: null, max: 50000 });
    expect(parsePriceParam(['20000-0'])).toEqual({ min: 20000, max: null });
    expect(parsePriceParam(['0-0'])).toEqual(ANY_PRICE);
  });

  it('모양이 틀리거나 최저가가 최고가보다 크면 버린다', () => {
    for (const raw of [
      '',
      '-',
      '20000',
      'free',
      '20,000-50,000',
      ' 20000-50000',
      '20000-50000원',
      '-5-10',
      '1e4-2e4',
      '50000-20000',
      // 입력칸이 받지 않는 8자리
      '10000000-',
      '-99999999999',
    ]) {
      expect(parsePriceParam([raw]), raw).toEqual(ANY_PRICE);
    }
  });

  it('여러 번 오면 처음으로 맞는 것 하나만 쓴다', () => {
    expect(parsePriceParam(['50000-20000', '10000-20000', '30000-'])).toEqual({
      min: 10000,
      max: 20000,
    });
  });
});

describe('예전 주소의 가격 구간(버튼으로 고르던 때)', () => {
  it('한 구간이면 같은 범위로 읽는다', () => {
    expect(parsePriceParam(['under_30k'])).toEqual({ min: null, max: 30000 });
    expect(parsePriceParam(['30k_50k'])).toEqual({ min: 30000, max: 50000 });
    expect(parsePriceParam(['50k_100k'])).toEqual({ min: 50000, max: 100000 });
    expect(parsePriceParam(['over_100k'])).toEqual({ min: 100000, max: null });
  });

  it('여러 구간이면 고른 구간이 모두 들어가는 가장 넓은 범위로 읽는다', () => {
    expect(parsePriceParam(['50k_100k', '30k_50k'])).toEqual({ min: 30000, max: 100000 });
    expect(parsePriceParam(['under_30k', '50k_100k'])).toEqual({ min: null, max: 100000 });
    expect(parsePriceParam(['over_100k', '30k_50k'])).toEqual({ min: 30000, max: null });
    expect(parsePriceParam(['under_30k', 'over_100k'])).toEqual(ANY_PRICE);
  });

  it('목록에 없는 값은 버리고, 새 모양의 값이 같이 있으면 그것을 쓴다', () => {
    expect(parsePriceParam(['free', '30k_50k'])).toEqual({ min: 30000, max: 50000 });
    expect(parsePriceParam(['30k_50k', '20000-'])).toEqual({ min: 20000, max: null });
    expect(parsePriceParam([])).toEqual(ANY_PRICE);
  });
});
