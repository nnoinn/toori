'use client';

// 홈 지도에 찍을 것(핀이나 묶음)과 목록을 서버에서 불러온다 (J4). 보이는 지도·주소창 값(필터·정렬)·고른 샵이 바뀌면 다시 부른다.
// 늦게 도착한 예전 응답은 버린다(어떤 조건으로 부른 결과인지 key로 비교).
// 새 조건을 불러오는 동안에는 이전 핀과 목록을 그대로 두고, 새 결과가 오면 한 번에 바꾼다(#199, result-view.ts).

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { fail } from '@/lib/result';

import { shopSurroundings } from '../map-place';
import type { MapMarks, MapShop, MapView } from '../types';
import { loadHomeMap, loadHomeSlots } from './actions';
import {
  appendPage,
  type Failed,
  loadPages,
  resultView,
  selectedShopGone,
  shopSlotCount,
  type Shown,
} from './result-view';
import type { ListItem } from './types';

type ListData = { items: ListItem[]; nextCursor: string | null; serverNow: string };

const LOAD_FAILED = '매물을 불러오지 못했어요. 잠시 후 다시 시도해 주세요';

const NO_ITEMS: ListItem[] = [];

export function useHomeSlots({
  view,
  search,
  shop,
  onShopGone,
}: {
  /** 보이는 지도. 아직 준비되지 않았으면 null */
  view: MapView | null;
  search: string;
  /** 핀으로 고른 샵. 목록에 이 샵의 매물만 온다 */
  shop: MapShop | null;
  /** 고른 샵의 매물이 모두 예약되거나 마감됐다. 화면이 고른 것을 풀면 전체를 다시 받는다 */
  onShopGone: () => void;
}) {
  const [attempt, setAttempt] = useState(0);
  // 고른 샵의 매물은 지도 영역이 아니라 그 샵 자리에서 찾는다. 목록이 올라와 지도가 줄어도 그대로다
  const around = useMemo(() => shop && shopSurroundings(shop), [shop]);
  const bounds = around ?? view?.bounds ?? null;
  const shopId = shop?.shopId ?? null;
  const mapKey = view ? JSON.stringify({ view, search, attempt }) : null;
  const listKey = bounds ? JSON.stringify({ bounds, search, shopId, attempt }) : null;

  // 마지막으로 받은 결과와, 지금 조건으로 불러오지 못한 이유를 따로 둔다
  const [mapShown, setMapShown] = useState<Shown<MapMarks> | null>(null);
  const [mapFailed, setMapFailed] = useState<Failed | null>(null);
  const [listShown, setListShown] = useState<Shown<ListData> | null>(null);
  const [listFailed, setListFailed] = useState<Failed | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreFailed, setMoreFailed] = useState<Failed | null>(null);
  // 이어 불러오기가 지금 목록에 대한 것인지 확인한다
  const listKeyRef = useRef(listKey);
  // 지금 조건으로 보이는 매물 수. 돌아와서 다시 받을 때 이만큼 받는다
  const loadedRef = useRef(0);
  const onShopGoneRef = useRef(onShopGone);
  useEffect(() => {
    onShopGoneRef.current = onShopGone;
    listKeyRef.current = listKey;
    loadedRef.current = listShown?.key === listKey ? listShown.data.items.length : 0;
  });

  useEffect(() => {
    if (!mapKey || !view) return;
    let current = true;
    loadHomeMap({ ...view, search })
      .then((result) => {
        if (!current) return;
        if (result.ok) {
          setMapShown({ key: mapKey, data: result.data });
          setMapFailed(null);
        } else setMapFailed({ key: mapKey, message: result.error.message });
      })
      .catch(() => {
        if (current) setMapFailed({ key: mapKey, message: LOAD_FAILED });
      });
    return () => {
      current = false;
    };
  }, [mapKey, view, search]);

  useEffect(() => {
    if (!listKey || !bounds) return;
    let current = true;
    void loadPages<ListData>(
      // 인터넷이 끊긴 실패도 쪽마다 그 자리에서 실패 결과로 바꾼다
      (cursor) =>
        loadHomeSlots({ bounds, search, shopId, cursor }).catch(() =>
          fail('LOAD_FAILED', LOAD_FAILED),
        ),
      appendPage,
      () => (current ? loadedRef.current : 0),
    ).then((result) => {
      if (!current) return;
      if (!result.ok) setListFailed({ key: listKey, message: result.error.message });
      else if (selectedShopGone(shopId, result.data.items)) {
        // 빈 목록 대신 보던 목록을 두고 전체를 다시 받는다. 핀도 없어진 샵이 남은 옛것이라 같이 받는다
        onShopGoneRef.current();
        setAttempt((n) => n + 1);
      } else {
        setListShown({ key: listKey, data: result.data });
        setListFailed(null);
        setMoreFailed(null);
      }
    });
    return () => {
      current = false;
    };
  }, [listKey, bounds, search, shopId]);

  const map = resultView(mapKey, mapShown, mapFailed);
  const list = resultView(listKey, listShown, listFailed);
  const slotCount = shop
    ? shopSlotCount(shop, map.data, list.current ? list.data : null)
    : map.data && map.data.items.reduce((sum, item) => sum + item.slotCount, 0);
  // 이어 불러오기는 지금 조건의 목록일 때만(이전 영역의 목록 뒤에 새 영역 매물을 붙이지 않게)
  const nextCursor = list.current ? (list.data?.nextCursor ?? null) : null;

  const loadMore = useCallback(async () => {
    if (!bounds || !nextCursor || loadingMore) return;
    const requestKey = listKey;
    setLoadingMore(true);
    setMoreFailed(null);
    // 실패하면 지금 목록은 그대로 두고 목록 끝에 안내와 '다시 시도'를 보여 준다. 저절로 다시 부르지 않는다
    // (목록 끝이 보이는 동안 끝없이 부르게 된다)
    try {
      const result = await loadHomeSlots({ bounds, search, shopId, cursor: nextCursor });
      if (listKeyRef.current !== requestKey) return;
      if (result.ok) setListShown((prev) => appendPage(prev, requestKey, result.data));
      else if (requestKey) setMoreFailed({ key: requestKey, message: result.error.message });
    } catch {
      if (requestKey) setMoreFailed({ key: requestKey, message: LOAD_FAILED });
    } finally {
      setLoadingMore(false);
    }
  }, [bounds, search, shopId, listKey, nextCursor, loadingMore]);

  return {
    /** 지도에 찍을 핀이나 묶음 */
    marks: map.data ?? undefined,
    /** 제목에 적을 매물 수. 고른 샵의 수이거나 보이는 지도 전체의 수다. 한 번도 받지 못했으면 null */
    slotCount,
    items: list.data?.items ?? NO_ITEMS,
    serverNow: list.data?.serverNow ?? null,
    /** loading·error는 보여줄 목록이 아직 없을 때만(처음 불러오기). 그 뒤로는 이전 목록을 두고 ready */
    status: list.initialLoading
      ? ('loading' as const)
      : list.data === null
        ? ('error' as const)
        : ('ready' as const),
    errorMessage: list.data === null ? (list.error ?? undefined) : undefined,
    /** 이전 핀·목록을 보여주면서 새 영역·조건을 불러오는 중 */
    refreshing: map.refreshing || list.refreshing,
    /** 이전 목록은 두고 새 영역·조건을 불러오지 못했다(목록 위에 안내와 '다시 시도') */
    refreshError: list.data !== null ? (list.error ?? map.error) : null,
    hasMore: Boolean(nextCursor),
    loadingMore,
    /** 다음 쪽을 받지 못한 이유(지금 조건일 때만) */
    moreError: moreFailed && moreFailed.key === listKey ? moreFailed.message : null,
    loadMore,
    retry: () => setAttempt((n) => n + 1),
  };
}
