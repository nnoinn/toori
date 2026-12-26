// 매물과 시간대 매물(#308)을 섞는 순서. 기댓값 출처: 정렬(C-205: 거리순·할인율순·빠른 시간순, 12/19 회의: 최신순·낮은 가격순),
// 시간대 정렬 값(#308 고객 화면 계획: 거리순은 샵 거리, 할인율순은 최대 할인율, 빠른 시간순은 가장 빠른 시작.
// 12/19 회의: 최신순은 시간대의 게시 시각, 낮은 가격순은 가장 싼 서비스), 20개씩 이어 불러오기(D8)

import { describe, expect, it } from 'vitest';

import type { MapShop } from '../types';
import type { SlotCursor } from './cursor';
import {
  addWindowPins,
  compareKeys,
  cursorKey,
  type Keyed,
  keyCursor,
  mergePage,
  mergeRanked,
  type WindowPin,
} from './merge';
import { SLOT_SORTS, type SlotSort } from './sort';

// id는 uuid 모양(소문자). 끝 숫자로 순서를 알 수 있게 한다
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const entry = (value: number, n: number): Keyed<string> => ({
  key: { value, id: uuid(n) },
  item: uuid(n),
});

// 거리순 줄(11/18 정찬형): 거리, 샵(같은 거리끼리 샵을 모은다), 시작 시각, id. 샵 id는 uuid(900 + 번호)
const placed = (value: number, shop: number, hour: number, n: number): Keyed<string> => ({
  key: { value, id: uuid(n), shop: uuid(900 + shop), time: Date.UTC(2026, 10, 19, hour) },
  item: uuid(n),
});

describe('매물과 시간대 섞기', () => {
  it('거리순: 거리가 같아도 같은 샵끼리 모이고, 같은 샵 안에서는 시작이 빠른 순(11/18 정찬형)', () => {
    // 샵 1과 샵 2는 같은 거리(같은 건물). id 순서대로 놓으면 두 샵의 매물이 섞인다
    const { items } = mergePage({
      sort: 'near',
      slots: [
        placed(100, 1, 15, 1),
        placed(100, 2, 11, 2),
        placed(100, 1, 11, 3),
        placed(50, 3, 18, 4),
      ],
      windows: [placed(100, 2, 13, 5)],
      cursor: null,
      size: 20,
    });
    expect(items).toEqual([uuid(4), uuid(3), uuid(1), uuid(2), uuid(5)]);
  });

  it('할인율순·빠른 시간순은 샵으로 묶지 않는다(값이 같으면 id 순)', () => {
    const { items } = mergePage({
      sort: 'discount',
      slots: [placed(30, 2, 11, 1), placed(30, 1, 15, 2), placed(30, 2, 9, 3)],
      windows: [],
      cursor: null,
      size: 20,
    });
    expect(items).toEqual([uuid(1), uuid(2), uuid(3)]);
  });

  it('거리순: 가까운 순, 거리가 같으면 id 순(같은 샵의 매물과 시간대)', () => {
    const { items } = mergePage({
      sort: 'near',
      slots: [entry(100, 3), entry(500, 1)],
      windows: [entry(100, 2), entry(300, 4)],
      cursor: null,
      size: 20,
    });
    expect(items).toEqual([uuid(2), uuid(3), uuid(4), uuid(1)]);
  });

  it('할인율순: 큰 순(시간대는 최대 할인율), 같으면 id 순', () => {
    const { items } = mergePage({
      sort: 'discount',
      slots: [entry(50, 2), entry(30, 3)],
      windows: [entry(30, 1), entry(40, 4)],
      cursor: null,
      size: 20,
    });
    expect(items).toEqual([uuid(2), uuid(4), uuid(1), uuid(3)]);
  });

  it('빠른 시간순: 시작이 빠른 순(시간대는 가장 빠른 시작)', () => {
    const t = (hour: number) => Date.UTC(2026, 10, 14, hour);
    const { items } = mergePage({
      sort: 'imminent',
      slots: [entry(t(10), 1), entry(t(15), 2)],
      windows: [entry(t(13), 3)],
      cursor: null,
      size: 20,
    });
    expect(items).toEqual([uuid(1), uuid(3), uuid(2)]);
  });

  it('최신순: 최근에 게시된 순(시간대는 시간대의 게시 시각), 게시 시각이 같으면 시작이 빠른 순, 그다음 id 순. 샵으로 묶지 않는다', () => {
    const published = (hour: number) => Date.UTC(2026, 11, 19, hour);
    const { items } = mergePage({
      sort: 'newest',
      slots: [
        placed(published(9), 1, 11, 1),
        // 한 번에 올린 매물 셋: 게시 시각이 같다
        placed(published(10), 2, 15, 2),
        placed(published(10), 1, 13, 5),
        placed(published(10), 2, 13, 3),
      ],
      windows: [placed(published(10), 3, 14, 4), placed(published(11), 3, 18, 6)],
      cursor: null,
      size: 20,
    });
    expect(items).toEqual([uuid(6), uuid(3), uuid(5), uuid(4), uuid(2), uuid(1)]);
  });

  it('낮은 가격순: 할인가가 싼 순(시간대는 가장 싼 서비스), 가격이 같으면 시작이 빠른 순, 그다음 id 순. 샵으로 묶지 않는다', () => {
    const { items } = mergePage({
      sort: 'cheapest',
      slots: [
        placed(30000, 1, 9, 1),
        placed(14000, 2, 15, 2),
        placed(14000, 1, 13, 5),
        placed(14000, 2, 13, 3),
      ],
      windows: [placed(14000, 3, 14, 4), placed(9900, 3, 18, 6)],
      cursor: null,
      size: 20,
    });
    expect(items).toEqual([uuid(6), uuid(3), uuid(5), uuid(4), uuid(2), uuid(1)]);
  });

  it('다 들어가면 다음 커서가 없고, 남은 시간대가 있으면 매물이 모자라도 커서를 준다', () => {
    const all = mergePage({
      sort: 'near',
      slots: [entry(1, 1)],
      windows: [entry(2, 2)],
      cursor: null,
      size: 2,
    });
    expect(all.nextCursor).toBeNull();
    const more = mergePage({
      sort: 'near',
      slots: [entry(1, 1)],
      windows: [entry(2, 2), entry(3, 3)],
      cursor: null,
      size: 2,
    });
    expect(more.items).toEqual([uuid(1), uuid(2)]);
    expect(more.nextCursor).toEqual({ sort: 'near', value: 2, id: uuid(2) });
  });

  // DB처럼 커서 뒤 매물을 (size + 1)개까지만 주는 한 쪽. DB도 같은 순서로 준다(queries.ts selectSlotPage의 ORDER BY)
  function readPage(
    sort: SlotSort,
    slots: Keyed<string>[],
    windows: Keyed<string>[],
    cursor: SlotCursor | null,
    size: number,
  ): { items: string[]; nextCursor: SlotCursor | null } {
    const compare = (a: Keyed<string>, b: Keyed<string>) => compareKeys(sort, a.key, b.key);
    const after: Keyed<string>['key'] | null = cursor ? cursorKey(cursor) : null;
    const dbRows = [...slots]
      .sort(compare)
      .filter((row) => !after || compare(row, { key: after, item: '' }) > 0)
      .slice(0, size + 1);
    return mergePage({ sort, slots: dbRows, windows, cursor, size });
  }

  // 끝까지 이어 불러와 본다
  function readAll(sort: SlotSort, slots: Keyed<string>[], windows: Keyed<string>[], size: number) {
    const pages: string[][] = [];
    let cursor: SlotCursor | null = null;
    for (let guard = 0; guard < 20; guard += 1) {
      const result = readPage(sort, slots, windows, cursor, size);
      pages.push(result.items);
      cursor = result.nextCursor;
      if (!cursor) break;
    }
    return pages;
  }

  const sorts = SLOT_SORTS.map(({ key }) => key);
  it.each(sorts)(
    '%s: 다음 쪽을 부르기 전에 새 매물이 올라오거나 앞의 매물이 빠져도, 남은 매물은 한 번씩만 순서대로 나온다 (3-1 점검 27번)',
    (sort) => {
      // 정렬 값과 시작 시각이 같은 매물이 많게 섞는다. 45줄(매물 38, 시간대 7)
      const row = (n: number) => placed([20, 30, 40][n % 3], (n % 4) + 1, 9 + ((n * 7) % 10), n);
      const slots = Array.from({ length: 38 }, (_, i) => row(i + 10));
      const windows = Array.from({ length: 7 }, (_, i) => row(i + 60));
      const inOrder = (a: Keyed<string>[], b: Keyed<string>[]) =>
        mergePage({ sort, slots: a, windows: b, cursor: null, size: 100 }).items;

      const first = readPage(sort, slots, windows, null, 20);
      expect(first.items).toEqual(inOrder(slots, windows).slice(0, 20));

      // 첫 쪽에서 세 개가 예약되어 빠지고(커서가 가리키는 마지막 매물도), 맨 앞과 맨 끝에 새 매물이 올라온다
      const gone = new Set([first.items[0], first.items[7], first.items[19]]);
      const stays = (list: Keyed<string>[]) => list.filter((item) => !gone.has(item.item));
      const [low, high] = [placed(1, 0, 1, 1), placed(99, 9, 23, 99)];
      const slotsLater = [...stays(slots), low, high];
      const newest = inOrder([low, high], [])[1];

      const rest = readPage(sort, slotsLater, stays(windows), first.nextCursor, 100);
      expect([...first.items, ...rest.items]).toEqual([...inOrder(slots, windows), newest]);
    },
  );

  it('20개씩 이어 불러오면 매물과 시간대가 빠지거나 겹치지 않고, 한 줄로 정렬된 순서 그대로다', () => {
    // 매물 25개와 시간대 7개. 거리·할인율이 같은 것끼리 섞여 있다
    const slots = Array.from({ length: 25 }, (_, i) => entry([10, 20, 30, 40, 50][i % 5], i + 1));
    const windows = Array.from({ length: 7 }, (_, i) => entry([20, 30, 50][i % 3], 100 + i));
    for (const sort of ['near', 'discount'] as const) {
      const pages = readAll(sort, slots, windows, 20);
      expect(pages.map((page) => page.length)).toEqual([20, 12]);
      const expected = mergePage({ sort, slots, windows, cursor: null, size: 100 }).items;
      expect(pages.flat()).toEqual(expected);
      expect(new Set(pages.flat()).size).toBe(32);
    }
  });

  it('거리순으로 같은 거리의 여러 샵을 이어 불러와도 샵끼리 모인 순서 그대로, 빠지거나 겹치지 않는다', () => {
    // 같은 거리 샵 3곳에 매물 9개씩, 시작 시각이 뒤섞여 있다
    const slots = Array.from({ length: 27 }, (_, i) =>
      placed(200, (i % 3) + 1, [15, 9, 12, 18, 10][i % 5], i + 1),
    );
    const windows = [placed(200, 2, 14, 100), placed(200, 3, 8, 101)];
    const pages = readAll('near', slots, windows, 20);
    expect(pages.map((page) => page.length)).toEqual([20, 9]);
    const flat = pages.flat();
    expect(flat).toEqual(
      mergePage({ sort: 'near', slots, windows, cursor: null, size: 100 }).items,
    );
    // 샵이 바뀌는 곳은 두 번뿐(샵 1 → 2 → 3)
    const shopOf = (id: string) =>
      [...slots, ...windows].find((entry) => entry.item === id)?.key.shop;
    const changes = flat.filter((id, i) => i > 0 && shopOf(id) !== shopOf(flat[i - 1])).length;
    expect(changes).toBe(2);
  });

  it('최신순·낮은 가격순으로 값이 같은 매물이 많아도 이어 불러온 순서가 한 번에 정렬한 순서 그대로다(빠지거나 겹치지 않는다)', () => {
    const published = (minute: number) => Date.UTC(2026, 11, 19, 9, minute);
    const values = {
      // 여러 시간을 한 번에 올려서 게시 시각·가격이 같은 매물이 여러 묶음
      newest: [published(0), published(30)],
      cheapest: [14000, 22000],
    } as const;
    for (const sort of ['newest', 'cheapest'] as const) {
      const slots = Array.from({ length: 27 }, (_, i) =>
        placed(values[sort][i % 2], (i % 3) + 1, [15, 9, 12, 18, 10][i % 5], i + 1),
      );
      const windows = Array.from({ length: 6 }, (_, i) =>
        placed(values[sort][i % 2], 4, [14, 8, 15][i % 3], 100 + i),
      );
      // 4개씩 끊으면 값이 같은 매물 사이에서 여러 번 끊긴다
      const pages = readAll(sort, slots, windows, 4);
      expect(pages.map((page) => page.length)).toEqual([4, 4, 4, 4, 4, 4, 4, 4, 1]);
      const flat = pages.flat();
      expect(flat).toEqual(mergePage({ sort, slots, windows, cursor: null, size: 100 }).items);
      expect(new Set(flat).size).toBe(33);
    }
  });

  it('거리순 커서는 거리·샵·시작 시각(ISO)·id로 주고받는다', () => {
    const key = { value: 120.5, id: uuid(1), shop: uuid(901), time: Date.UTC(2026, 10, 19, 2) };
    const cursor = keyCursor('near', key);
    expect(cursor).toEqual({
      sort: 'near',
      value: 120.5,
      id: uuid(1),
      shopId: uuid(901),
      startAt: '2026-11-19T02:00:00.000Z',
    });
    expect(cursorKey(cursor)).toEqual(key);
  });

  it('최신순 커서는 게시 시각·시작 시각(ISO)·id로, 낮은 가격순 커서는 할인가·시작 시각(ISO)·id로 주고받는다(샵은 넣지 않는다)', () => {
    const start = Date.UTC(2026, 11, 20, 2);
    const published = Date.UTC(2026, 11, 19, 1, 2, 3, 456);
    const withShop = { id: uuid(1), shop: uuid(901), time: start };

    const newest = keyCursor('newest', { value: published, ...withShop });
    expect(newest).toEqual({
      sort: 'newest',
      value: '2026-12-19T01:02:03.456Z',
      id: uuid(1),
      startAt: '2026-12-20T02:00:00.000Z',
    });
    expect(cursorKey(newest)).toEqual({ value: published, id: uuid(1), time: start });

    const cheapest = keyCursor('cheapest', { value: 14000, ...withShop });
    expect(cheapest).toEqual({
      sort: 'cheapest',
      value: 14000,
      id: uuid(1),
      startAt: '2026-12-20T02:00:00.000Z',
    });
    expect(cursorKey(cheapest)).toEqual({ value: 14000, id: uuid(1), time: start });
  });

  it('빠른 시간순 커서는 시작 시각(ISO)으로 주고받는다', () => {
    const at = Date.UTC(2026, 10, 14, 4, 30);
    const cursor = keyCursor('imminent', { value: at, id: uuid(1) });
    expect(cursor).toEqual({ sort: 'imminent', value: '2026-11-14T04:30:00.000Z', id: uuid(1) });
    expect(cursorKey(cursor)).toEqual({ value: at, id: uuid(1) });
  });

  it('할인율순·빠른 시간순 커서에는 샵·시작 시각을 넣지 않는다(목록 조회는 정렬 값에 늘 넣지만, 이 두 정렬은 쓰지 않는다)', () => {
    // 목록 조회(slotSortKey)는 정렬과 상관없이 샵 id와 시작 시각을 함께 넣는다
    const time = Date.UTC(2026, 10, 14, 4, 30);
    const withShop = { id: uuid(1), shop: uuid(901), time };
    expect(keyCursor('discount', { value: 30, ...withShop })).toEqual({
      sort: 'discount',
      value: 30,
      id: uuid(1),
    });
    expect(keyCursor('imminent', { value: time, ...withShop })).toEqual({
      sort: 'imminent',
      value: '2026-11-14T04:30:00.000Z',
      id: uuid(1),
    });
  });
});

describe('비슷한 결과 섞기 (C-210, 12/22 nnoinn)', () => {
  const ranked = (value: number, n: number, rank?: number) => ({ ...entry(value, n), rank });

  it('맞는 낱말이 많은 것부터, 같으면 고른 정렬 순서로 앞에서 N개만', () => {
    const entries = [
      ranked(30, 1, 1),
      ranked(10, 2, 2),
      ranked(20, 3, 1),
      ranked(50, 4, 2),
      ranked(40, 5, 1),
    ];
    // 낮은 가격순: 2개 맞은 것(10원, 50원) → 1개 맞은 것(20원, 30원, 40원)
    expect(mergeRanked('cheapest', entries, 10)).toEqual([2, 4, 3, 1, 5].map(uuid));
    // 할인율순(큰 순)이면 같은 수 안에서 큰 값이 먼저
    expect(mergeRanked('discount', entries, 10)).toEqual([4, 2, 5, 1, 3].map(uuid));
    expect(mergeRanked('cheapest', entries, 3)).toEqual([2, 4, 3].map(uuid));
  });

  it('맞는 낱말 수가 없으면 고른 정렬 순서 그대로다(한 번에 정렬한 mergePage 첫 쪽과 같다)', () => {
    const slots = [entry(10, 1), entry(30, 2), entry(50, 3)];
    const windows = [entry(20, 4), entry(40, 5)];
    expect(mergeRanked('cheapest', [...slots, ...windows], 4)).toEqual(
      mergePage({ sort: 'cheapest', slots, windows, cursor: null, size: 4 }).items,
    );
  });
});

describe('지도 핀에 시간대 더하기', () => {
  const shop = (n: number, slotCount: number): MapShop => ({
    shopId: uuid(n),
    name: `샵 ${n}`,
    lat: 37.3,
    lng: 126.8,
    slotCount,
    category: 'hair',
    sigunguCode: '41273',
  });
  const pin = (n: number): WindowPin => ({
    shopId: uuid(n),
    shopName: `샵 ${n}`,
    lat: 37.31,
    lng: 126.81,
    category: 'nail_lash',
    sigunguCode: '41271',
  });

  it('매물이 있는 샵은 매물 수에 1을 더하고, 시간대만 있는 샵은 매물 1개 핀이 된다', () => {
    const result = addWindowPins([shop(1, 2), shop(2, 1)], [pin(2), pin(3)], 300);
    expect(result.map((item) => [item.shopId, item.slotCount])).toEqual([
      [uuid(1), 2],
      [uuid(2), 2],
      [uuid(3), 1],
    ]);
    expect(result[2]).toEqual({
      shopId: uuid(3),
      name: '샵 3',
      lat: 37.31,
      lng: 126.81,
      slotCount: 1,
      category: 'nail_lash',
      sigunguCode: '41271',
    });
  });

  it('매물 수가 같으면 샵 id 순이라 상한에서 잘리는 핀이 늘 같다(selectMapShops와 같은 순서)', () => {
    const result = addWindowPins([shop(3, 1), shop(1, 1)], [pin(2)], 2);
    expect(result.map((item) => item.shopId)).toEqual([uuid(1), uuid(2)]);
  });

  it('매물 많은 순으로 다시 세우고 상한까지만 준다. 받은 핀은 바꾸지 않는다', () => {
    const before = [shop(1, 1), shop(2, 1)];
    const result = addWindowPins(before, [pin(2)], 1);
    expect(result.map((item) => item.shopId)).toEqual([uuid(2)]);
    expect(before[1].slotCount).toBe(1);
  });
});
