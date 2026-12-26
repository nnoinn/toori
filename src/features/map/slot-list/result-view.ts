// 홈 지도 핀·목록을 새 조건으로 다시 불러오는 동안 무엇을 보여줄지 (J4, #199). 화면 없이 테스트한다.
// 지도를 움직일 때마다 핀과 목록을 비우면 깜박이고, 목록 높이가 바뀌어 지도 크기까지 흔들린다(#199, #203).
// 그래서 새 결과가 올 때까지 이전 결과를 그대로 보여주고, 회색 카드는 처음 불러올 때만 쓴다.

import { ok, type Result } from '@/lib/result';

import type { MapMarks, MapShop } from '../types';
import { type ListItem, listItemKey } from './types';

/** 한 조건(key: 지도 영역·필터·고른 샵)으로 받은 결과 */
export type Shown<T> = { key: string; data: T };

/** 한 조건으로 불러오지 못했을 때 */
export type Failed = { key: string; message: string };

export type ResultView<T> = {
  /** 보여줄 결과. 새 조건의 결과가 오기 전까지는 이전 결과다. 한 번도 받지 못했으면 null */
  data: T | null;
  /** 보여줄 결과가 아직 없고 불러오는 중(회색 카드) */
  initialLoading: boolean;
  /** 이전 결과를 보여주면서 새 조건을 불러오는 중(제목 옆 작은 표시) */
  refreshing: boolean;
  /** 지금 조건을 불러오지 못한 이유. 보여줄 결과가 있으면 그 위에 안내, 없으면 오류 화면 */
  error: string | null;
  /** 보여주는 결과가 지금 조건의 것인지(이어 불러오기는 이때만 한다) */
  current: boolean;
};

export function resultView<T>(
  key: string | null,
  shown: Shown<T> | null,
  failed: Failed | null,
): ResultView<T> {
  const error = key !== null && failed?.key === key ? failed.message : null;
  const current = key !== null && shown?.key === key;
  return {
    data: shown?.data ?? null,
    initialLoading: shown === null && error === null,
    refreshing: shown !== null && !current && error === null,
    error,
    current,
  };
}

/**
 * 지도에서 고른 샵의 매물이 모두 없어졌는지(예약·마감됨). 그 샵의 목록을 다시 받았는데 비었으면 고른 것을 풀어 전체를 보여 준다.
 * 그대로 두면 목록이 비고, 폰에는 [전체 보기]도 없어서 지도를 움직여야 풀린다(#1012).
 * 핀으로 보지 않는다. 샵이 많으면 핀 대신 시·군·구마다 센 수가 오고, 지도 칸이 줄면 그 핀이 보이는 영역 밖으로 나가기도 한다(손-3)
 */
export function selectedShopGone(shopId: string | null, items: readonly unknown[]): boolean {
  return shopId !== null && items.length === 0;
}

/**
 * 고른 샵의 제목에 적을 매물 수. 그 샵의 목록(list)을 끝까지 받았으면 목록에 있는 수, 아직이면 지금 핀(marks)의 수다.
 * 핀이 보이는 영역 밖으로 나갔거나 핀 대신 시·군·구마다 센 수를 받았으면 핀을 누를 때의 수(shop)를 쓴다
 */
export function shopSlotCount(
  shop: MapShop,
  marks: MapMarks | null,
  list: { items: readonly unknown[]; nextCursor: string | null } | null,
): number {
  if (list && !list.nextCursor) return list.items.length;
  const pin = marks?.kind === 'shops' && marks.items.find(({ shopId }) => shopId === shop.shopId);
  return (pin || shop).slotCount;
}

/** 이어 불러온 한 쪽(20개) */
export type ListPage<I> = { items: I[]; nextCursor: string | null; serverNow: string };

/**
 * 이어 불러온 쪽을 지금 목록 뒤에 붙인다(지도 홈 목록과 지도 없는 매물 목록이 같이 쓴다).
 * - 부를 때의 조건(requestKey)과 지금 목록의 조건이 다르면(그사이 지도를 움직이거나 필터를 바꿨으면) 붙이지 않는다.
 *   이전 영역의 목록 뒤에 새 영역 매물이 붙지 않게
 * - 이미 목록에 있는 매물·시간대는 다시 붙이지 않는다. 앞 쪽을 받은 뒤 원장님이 할인율·시간을 고치거나
 *   시간이 지나 시간대의 가장 빠른 시작이 바뀌면 같은 줄이 다음 쪽에 또 올 수 있어서다(같은 카드가 두 번 보이지 않게)
 * - 목록에 같이 있는 다른 값(전체 매물 수 등)은 그대로 둔다
 */
export function appendPage<I extends ListItem, T extends ListPage<I>>(
  prev: Shown<T> | null,
  requestKey: string | null,
  page: ListPage<I>,
): Shown<T> | null {
  if (!prev || prev.key !== requestKey) return prev;
  const seen = new Set(prev.data.items.map(listItemKey));
  return {
    ...prev,
    data: {
      ...prev.data,
      items: [...prev.data.items, ...page.items.filter((item) => !seen.has(listItemKey(item)))],
      nextCursor: page.nextCursor,
      serverNow: page.serverNow,
    },
  };
}

/**
 * 첫 쪽부터 다시 받아 한 목록으로 준다. 이미 더 불러와 보고 있었으면 그 수(loaded)가 될 때까지 이어 받는다.
 * 다른 화면에 갔다가 돌아오면 남아 있던 화면(Activity)이 목록을 다시 받는다. 이때 첫 쪽부터 바꾸면 보던 매물이
 * 사라지고 자리가 위로 튄다(3-1 점검 23번). 한 쪽이라도 받지 못하면 실패이고, 화면은 보던 목록을 그대로 둔다
 */
export async function loadPages<T extends ListPage<ListItem>>(
  loadPage: (cursor: string | null) => Promise<Result<T>>,
  append: (prev: Shown<T>, requestKey: string, page: T) => Shown<T> | null,
  /** 지금 보이는 매물 수. 받는 동안에도 목록 끝에서 늘 수 있어 쪽마다 다시 묻는다 */
  loaded: () => number,
): Promise<Result<T>> {
  const first = await loadPage(null);
  if (!first.ok) return first;
  let list = first.data;
  while (list.nextCursor && list.items.length < loaded()) {
    const next = await loadPage(list.nextCursor);
    if (!next.ok) return next;
    const longer = append({ key: '', data: list }, '', next.data)?.data ?? list;
    if (longer.items.length === list.items.length) break;
    list = longer;
  }
  return ok(list);
}

/** 검색 목록의 한 쪽. 딱 맞는 결과의 마지막 쪽에 비슷한 결과(C-210)가 같이 온다 */
export type SearchPage<I> = ListPage<I> & { similar: I[] };

/**
 * 이어 불러온 쪽을 붙이고(appendPage), 비슷한 결과(C-210)는 이 쪽에서 받은 것 중 위에 없는 매물·시간대로 바꾼다.
 * 서버는 이 쪽을 부른 시각으로 딱 맞는 시간대를 가린다. 앞 쪽을 받은 뒤 시간이 지나거나 누가 예약해서 그 시간대의
 * 딱 맞는 서비스를 고를 수 없게 되면, 위에 이미 나온 시간대가 비슷한 결과로도 온다(같은 카드가 위아래에 두 번 보이지 않게)
 */
export function appendSearchPage<I extends ListItem, T extends SearchPage<I>>(
  prev: Shown<T> | null,
  requestKey: string | null,
  page: SearchPage<I>,
): Shown<T> | null {
  const next = appendPage(prev, requestKey, page);
  if (!next || next === prev) return next;
  const above = new Set(next.data.items.map(listItemKey));
  const similar = page.similar.filter((item) => !above.has(listItemKey(item)));
  return { ...next, data: { ...next.data, similar } };
}
