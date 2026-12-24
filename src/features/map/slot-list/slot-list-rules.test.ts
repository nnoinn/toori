import { describe, expect, it } from 'vitest';

import { decodeCursor, encodeCursor } from './cursor';
import { formatDistance } from './distance';
import { applySortToSearch, DEFAULT_SORT, parseSort, SLOT_SORTS } from './sort';

const ID = '3f1c2b9e-8a4d-4c1e-9b2f-1a2b3c4d5e6f';
const SHOP = '7a2d4c6e-1b3f-4a5c-8d9e-0f1a2b3c4d5e';

describe('정렬', () => {
  it('기본은 거리순, 목록에 없는 값도 거리순', () => {
    expect(DEFAULT_SORT).toBe('near');
    expect(parseSort(undefined)).toBe('near');
    expect(parseSort('price')).toBe('near');
  });

  it('정렬 버튼은 거리순·할인율순·빠른 시간순·최신순·낮은 가격순 순서로 다섯 개다(12/19 회의)', () => {
    expect(SLOT_SORTS.map((sort) => sort.label)).toEqual([
      '거리순',
      '할인율순',
      '빠른 시간순',
      '최신순',
      '낮은 가격순',
    ]);
  });

  it('주소창 값을 읽는다. 빠른 시간순은 예전 임박순 주소(sort=imminent) 그대로다', () => {
    expect(parseSort('discount')).toBe('discount');
    expect(parseSort(['imminent', 'near'])).toBe('imminent');
    expect(SLOT_SORTS.find((sort) => sort.label === '빠른 시간순')?.key).toBe('imminent');
    expect(parseSort('newest')).toBe('newest');
    expect(parseSort('cheapest')).toBe('cheapest');
  });

  it('기본 정렬이면 주소창에서 지우고, 다른 값은 그대로 둔다', () => {
    expect(
      applySortToSearch(new URLSearchParams('sort=discount&category=hair'), 'near').toString(),
    ).toBe('category=hair');
    expect(applySortToSearch(new URLSearchParams('category=hair'), 'imminent').toString()).toBe(
      'category=hair&sort=imminent',
    );
  });
});

describe('거리 글자', () => {
  it('1km 미만은 10m 단위', () => {
    expect(formatDistance(0)).toBe('10m');
    expect(formatDistance(347)).toBe('350m');
    expect(formatDistance(994)).toBe('990m');
  });

  it('반올림해서 1000m가 되면 km로', () => {
    expect(formatDistance(996)).toBe('1.0km');
  });

  it('1km 이상은 소수 한 자리, 10km 이상은 정수', () => {
    expect(formatDistance(1234)).toBe('1.2km');
    expect(formatDistance(9960)).toBe('10.0km');
    expect(formatDistance(12_400)).toBe('12km');
  });

  it('거리를 모르면 표시하지 않는다', () => {
    for (const value of [null, undefined, Number.NaN, -1])
      expect(formatDistance(value)).toBeUndefined();
  });
});

describe('커서', () => {
  it('만들고 읽으면 같은 값(거리순은 샵·시작 시각도 담는다, 11/18)', () => {
    for (const cursor of [
      { sort: 'near', value: 532.7, id: ID, shopId: SHOP, startAt: '2026-11-19T02:00:00.000Z' },
      { sort: 'discount', value: 40, id: ID },
      { sort: 'imminent', value: '2026-10-25T05:00:00.000Z', id: ID },
      {
        sort: 'newest',
        value: '2026-12-19T01:02:03.456Z',
        id: ID,
        startAt: '2026-12-20T02:00:00.000Z',
      },
      { sort: 'cheapest', value: 14000, id: ID, startAt: '2026-12-20T02:00:00.000Z' },
    ] as const) {
      expect(decodeCursor(encodeCursor(cursor), cursor.sort)).toEqual(cursor);
    }
  });

  it('샵·시작 시각이 없는 예전 거리순 커서는 버린다(처음부터)', () => {
    expect(decodeCursor(encodeCursor({ sort: 'near', value: 532.7, id: ID }), 'near')).toBeNull();
  });

  it('지금 정렬과 다른 커서는 버린다(처음부터)', () => {
    // 모양은 맞는 커서여야 정렬을 견주는지 볼 수 있다(제 정렬로는 읽힌다)
    const startAt = '2026-12-20T02:00:00.000Z';
    const near = encodeCursor({ sort: 'near', value: 100, id: ID, shopId: SHOP, startAt });
    const cheapest = encodeCursor({ sort: 'cheapest', value: 40, id: ID, startAt });
    expect(decodeCursor(near, 'near')).not.toBeNull();
    expect(decodeCursor(near, 'cheapest')).toBeNull();
    expect(decodeCursor(cheapest, 'cheapest')).not.toBeNull();
    expect(decodeCursor(cheapest, 'discount')).toBeNull();
  });

  it('모양이 이상하면 버린다', () => {
    const bad = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const cases = [
      [undefined, 'near'],
      ['', 'near'],
      ['not-base64-json', 'near'],
      ['a'.repeat(600), 'near'],
      [
        bad({ sort: 'near', value: -5, id: ID, shopId: SHOP, startAt: '2026-11-19T02:00:00Z' }),
        'near',
      ],
      [
        bad({ sort: 'near', value: 1, id: 'abc', shopId: SHOP, startAt: '2026-11-19T02:00:00Z' }),
        'near',
      ],
      [
        bad({ sort: 'near', value: 1, id: ID, shopId: 'abc', startAt: '2026-11-19T02:00:00Z' }),
        'near',
      ],
      [bad({ sort: 'near', value: 1, id: ID, shopId: SHOP, startAt: 'tomorrow' }), 'near'],
      [bad({ sort: 'discount', value: 33.3, id: ID }), 'discount'],
      [bad({ sort: 'discount', value: 120, id: ID }), 'discount'],
      [bad({ sort: 'imminent', value: 'tomorrow', id: ID }), 'imminent'],
      [bad({ sort: 'newest', value: 'today', id: ID, startAt: '2026-12-20T02:00:00Z' }), 'newest'],
      // 시작 시각이 없으면 값이 같은 매물 사이에서 이어 받을 곳을 알 수 없다
      [bad({ sort: 'newest', value: '2026-12-19T01:00:00Z', id: ID }), 'newest'],
      [bad({ sort: 'cheapest', value: 14000, id: ID }), 'cheapest'],
      [bad({ sort: 'cheapest', value: -1, id: ID, startAt: '2026-12-20T02:00:00Z' }), 'cheapest'],
      // DB 정수 칸을 넘는 값은 조회가 오류로 끝나서 받지 않는다
      [
        bad({ sort: 'cheapest', value: 2_147_483_648, id: ID, startAt: '2026-12-20T02:00:00Z' }),
        'cheapest',
      ],
    ] as const;
    for (const [raw, sort] of cases) expect(decodeCursor(raw, sort)).toBeNull();
  });
});
