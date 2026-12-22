// 지금 매물과 시간대 매물(#308)을 한 목록·한 지도로 섞는다. 화면 없이 테스트한다.
// 매물은 DB가 정렬해 오고, 시간대(listSlotWindows)는 범위 안 것을 모두 받아 여기서 같은 순서로 끼워 넣는다.
// 정렬 값: 거리순은 샵 거리, 할인율순은 할인율(시간대는 서비스 중 가장 큰 할인율), 빠른 시간순은 시작 시각(시간대는 가장 빠른 시작),
// 최신순은 게시 시각, 낮은 가격순은 할인가(시간대는 서비스 중 가장 낮은 할인가).
// 같은 정렬 값끼리는 id 오름차순이다. DB의 uuid 순서는 소문자 uuid 글자를 앞에서부터 비교한 순서와 같다.
// 거리순만은 거리가 같으면 샵 id → 시작 시각 → id 순이다. 같은 샵 매물이 붙어서 시작이 빠른 순으로 나오고,
// 거리가 같은 두 샵(같은 건물)도 섞이지 않는다(11/18 정찬형). 할인율순·빠른 시간순은 그대로다.
// 최신순·낮은 가격순은 값이 같으면 시작 시각 → id 순이다. 원장님이 여러 시간을 한 번에 올리면 게시 시각과 가격이 모두 같아서,
// id 순이면 같은 샵의 같은 서비스가 뒤죽박죽인 시각으로 이어진다(12/19 회의)

import type { MapShop } from '../types';
import type { SlotCursor } from './cursor';
import type { SlotSort } from './sort';

/** 값이 큰 것부터 놓는 정렬(할인율이 큰 순, 최근에 게시된 순). 나머지는 작은 것부터 */
const LARGEST_FIRST: readonly SlotSort[] = ['discount', 'newest'];

/** 정렬 값이 시각인 정렬. 커서에는 ISO로 담는다 */
const TIME_VALUE: readonly SlotSort[] = ['imminent', 'newest'];

/** 정렬 값이 같으면 시작이 빠른 순으로 놓는 정렬. 커서에 시작 시각을 같이 담는다 */
const TIE_BY_START: readonly SlotSort[] = ['near', 'newest', 'cheapest'];

/**
 * 한 줄의 정렬 값. value는 near: 거리(m), discount: 할인율(%), imminent: 시작 시각(ms), newest: 게시 시각(ms), cheapest: 할인가(원).
 * 값이 같을 때 shop(샵 id)은 거리순에서만, time(시작 시각 ms, 시간대는 가장 빠른 시작)은 거리순·최신순·낮은 가격순에서 쓴다
 */
export type SortKey = { value: number; id: string; shop?: string; time?: number };

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export type Keyed<T> = { key: SortKey; item: T };

/** 목록 순서에서 a가 b보다 앞이면 음수 */
export function compareKeys(sort: SlotSort, a: SortKey, b: SortKey): number {
  const byValue = LARGEST_FIRST.includes(sort) ? b.value - a.value : a.value - b.value;
  if (byValue !== 0) return byValue;
  if (sort === 'near') {
    const byShop = compareText(a.shop ?? '', b.shop ?? '');
    if (byShop !== 0) return byShop;
  }
  if (TIE_BY_START.includes(sort)) {
    const byTime = (a.time ?? 0) - (b.time ?? 0);
    if (byTime !== 0) return byTime;
  }
  return compareText(a.id, b.id);
}

/** 커서(마지막으로 본 한 줄) → 정렬 값 */
export function cursorKey(cursor: SlotCursor): SortKey {
  const key: SortKey = {
    value: TIME_VALUE.includes(cursor.sort)
      ? new Date(cursor.value).getTime()
      : Number(cursor.value),
    id: cursor.id,
  };
  if (cursor.sort === 'near' && cursor.shopId) key.shop = cursor.shopId;
  if (TIE_BY_START.includes(cursor.sort) && cursor.startAt) {
    key.time = new Date(cursor.startAt).getTime();
  }
  return key;
}

/** 정렬 값 → 커서 */
export function keyCursor(sort: SlotSort, key: SortKey): SlotCursor {
  const cursor: SlotCursor = {
    sort,
    value: TIME_VALUE.includes(sort) ? new Date(key.value).toISOString() : key.value,
    id: key.id,
  };
  if (sort === 'near' && key.shop !== undefined) cursor.shopId = key.shop;
  if (TIE_BY_START.includes(sort) && key.time !== undefined) {
    cursor.startAt = new Date(key.time).toISOString();
  }
  return cursor;
}

/**
 * 목록 한 쪽. slots는 DB가 정렬해 커서 뒤부터 (size + 1)개까지 가져온 매물, windows는 범위 안 시간대 전체다.
 * 시간대는 커서 뒤의 것만 남기고 매물과 섞어 앞에서 size개를 준다.
 * 매물을 size + 1개까지만 가져와도 앞 size개는 정확하다(그 안에 들어갈 매물은 모두 가져온 것 안에 있다).
 * 남은 매물이나 시간대가 있으면 마지막 줄을 다음 커서로 준다
 */
export function mergePage<T>(input: {
  sort: SlotSort;
  slots: Keyed<T>[];
  windows: Keyed<T>[];
  cursor: SlotCursor | null;
  size: number;
}): { items: T[]; nextCursor: SlotCursor | null } {
  const { sort, cursor, size } = input;
  const after = cursor ? cursorKey(cursor) : null;
  const windows = after
    ? input.windows.filter((entry) => compareKeys(sort, entry.key, after) > 0)
    : input.windows;
  const merged = [...input.slots, ...windows].sort((a, b) => compareKeys(sort, a.key, b.key));
  const page = merged.slice(0, size);
  const last = page.at(-1);
  return {
    items: page.map((entry) => entry.item),
    nextCursor: merged.length > size && last ? keyCursor(sort, last.key) : null,
  };
}

/**
 * 비슷한 결과(C-210) 섞기: rank가 큰 것(맞는 낱말이 많은 것)부터, rank가 같으면 고른 정렬 순서로 앞에서 size개.
 * rank가 없으면 0으로 본다. 매물은 DB가 같은 순서로 size개까지 가져온 것이라 앞 size개는 정확하다(mergePage와 같은 이유)
 */
export function mergeRanked<T>(
  sort: SlotSort,
  entries: readonly (Keyed<T> & { rank?: number })[],
  size: number,
): T[] {
  return [...entries]
    .sort((a, b) => (b.rank ?? 0) - (a.rank ?? 0) || compareKeys(sort, a.key, b.key))
    .slice(0, size)
    .map((entry) => entry.item);
}

/** 지도 핀에 더할 시간대 하나 */
export type WindowPin = {
  shopId: string;
  shopName: string;
  lat: number;
  lng: number;
  category: NonNullable<MapShop['category']>;
  sigunguCode: string;
};

/**
 * 지도 핀(샵별 매물 수)에 시간대를 1개씩 더한다. 매물이 없고 시간대만 있는 샵은 새 핀이 된다.
 * 매물 많은 순(같으면 샵 id 순)으로 다시 세워 상한까지 준다(selectMapShops와 같은 순서)
 */
export function addWindowPins(shops: MapShop[], windows: WindowPin[], limit: number): MapShop[] {
  if (windows.length === 0) return shops;
  const byShop = new Map(shops.map((shop) => [shop.shopId, { ...shop }]));
  for (const window of windows) {
    const pin = byShop.get(window.shopId);
    if (pin) {
      pin.slotCount += 1;
      continue;
    }
    byShop.set(window.shopId, {
      shopId: window.shopId,
      name: window.shopName,
      lat: window.lat,
      lng: window.lng,
      slotCount: 1,
      category: window.category,
      sigunguCode: window.sigunguCode,
    });
  }
  return [...byShop.values()]
    .sort(
      (a, b) =>
        b.slotCount - a.slotCount || (a.shopId < b.shopId ? -1 : a.shopId > b.shopId ? 1 : 0),
    )
    .slice(0, limit);
}
