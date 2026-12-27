'use client';

// 지도 없는 매물 목록을 서버에서 불러온다 (#215). 범위(시·군·구)는 서버가 위치 쿠키로 정하고, 화면은 필터·정렬만 넘긴다.
// 필터·정렬·동네가 바뀌면 다시 부르고, 그동안 이전 목록을 그대로 둔다(지도 홈과 같은 방식, result-view.ts).
// 다른 화면에 갔다가 돌아와도 다시 부른다(Activity). 더 불러와 둔 만큼 받아서 한 번에 바꾼다(loadPages, 3-1 점검 23번).
// 검색 중이면 딱 맞는 결과의 마지막 쪽과 함께 비슷한 결과(C-210)가 온다. 가장 나중에 받은 쪽의 것을 쓴다.
// 떠난 사이 동네가 바뀌었으면(다른 탭, 내 위치의 하루가 지남) 서버가 매물 대신 LOCATION_CHANGED를 준다. 그때는 화면을 통째로 새로 읽는다.

import { useCallback, useEffect, useRef, useState } from 'react';

import { useRefresh } from '@/components/ui/use-refresh';
import { loadRegionSlots } from '@/features/map/slot-list/actions';
import {
  appendSearchPage,
  type Failed,
  loadPages,
  resultView,
  type Shown,
} from '@/features/map/slot-list/result-view';
import type { ListItem } from '@/features/map/slot-list/types';
import { fail, type ResultError } from '@/lib/result';

type ListData = {
  items: ListItem[];
  nextCursor: string | null;
  serverNow: string;
  total: number | null;
  /** 비슷한 결과(C-210). 딱 맞는 결과를 끝까지 받기 전이나 검색이 아니면 빈 목록 */
  similar: ListItem[];
};

const LOAD_FAILED = '매물을 불러오지 못했어요. 잠시 후 다시 시도해 주세요';
const NO_ITEMS: ListItem[] = [];

export function useRegionSlots({
  location,
  search,
}: {
  /** 화면에 적힌 동네·내 위치(locationKey) */
  location: string;
  search: string;
}) {
  const refresh = useRefresh();
  const [attempt, setAttempt] = useState(0);
  const key = JSON.stringify({ location, search, attempt });
  const [shown, setShown] = useState<Shown<ListData> | null>(null);
  const [failed, setFailed] = useState<Failed | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreFailed, setMoreFailed] = useState<Failed | null>(null);
  // 이어 불러오기가 지금 목록에 대한 것인지 확인한다
  const keyRef = useRef(key);
  // 지금 조건으로 보이는 매물 수. 돌아와서 다시 받을 때 이만큼 받는다
  const loadedRef = useRef(0);
  useEffect(() => {
    keyRef.current = key;
    loadedRef.current = shown?.key === key ? shown.data.items.length : 0;
  });

  // 동네가 바뀌었으면 화면을 새로 읽는다. 새 화면이 오면 새 동네로 다시 부르고, 그때까지는 보던 목록에 안내가 붙어 있다
  const rereadIfMoved = useCallback(
    (error: ResultError) => {
      if (error.code === 'LOCATION_CHANGED') void refresh({ waitForOpen: true });
    },
    [refresh],
  );

  useEffect(() => {
    let current = true;
    void loadPages<ListData>(
      // 인터넷이 끊긴 실패도 쪽마다 그 자리에서 실패 결과로 바꾼다
      (cursor) =>
        loadRegionSlots({ search, cursor, location }).catch(() => fail('LOAD_FAILED', LOAD_FAILED)),
      appendSearchPage,
      () => (current ? loadedRef.current : 0),
    ).then((result) => {
      if (!current) return;
      if (result.ok) {
        setShown({ key, data: result.data });
        setFailed(null);
        setMoreFailed(null);
      } else {
        setFailed({ key, message: result.error.message });
        rereadIfMoved(result.error);
      }
    });
    return () => {
      current = false;
    };
  }, [key, search, location, rereadIfMoved]);

  const view = resultView(key, shown, failed);
  const nextCursor = view.current ? (view.data?.nextCursor ?? null) : null;

  const loadMore = useCallback(async () => {
    if (!nextCursor || loadingMore) return;
    const requestKey = key;
    setLoadingMore(true);
    setMoreFailed(null);
    // 실패하면 지금 목록은 그대로 두고 목록 끝에 안내와 '다시 시도'를 보여 준다. 저절로 다시 부르지 않는다
    // (목록 끝이 보이는 동안 끝없이 부르게 된다)
    try {
      const result = await loadRegionSlots({ search, cursor: nextCursor, location });
      if (keyRef.current !== requestKey) return;
      if (result.ok) setShown((prev) => appendSearchPage(prev, requestKey, result.data));
      else {
        setMoreFailed({ key: requestKey, message: result.error.message });
        rereadIfMoved(result.error);
      }
    } catch {
      setMoreFailed({ key: requestKey, message: LOAD_FAILED });
    } finally {
      setLoadingMore(false);
    }
  }, [key, search, location, nextCursor, loadingMore, rereadIfMoved]);

  return {
    items: view.data?.items ?? NO_ITEMS,
    serverNow: view.data?.serverNow ?? null,
    /** 범위 안 매물 수. 처음 불러오기 전이면 null */
    total: view.data?.total ?? null,
    similar: view.data?.similar ?? NO_ITEMS,
    status: view.initialLoading
      ? ('loading' as const)
      : view.data === null
        ? ('error' as const)
        : ('ready' as const),
    errorMessage: view.data === null ? (view.error ?? undefined) : undefined,
    refreshing: view.refreshing,
    refreshError: view.data !== null ? view.error : null,
    hasMore: Boolean(nextCursor),
    loadingMore,
    /** 다음 쪽을 받지 못한 이유(지금 조건일 때만) */
    moreError: moreFailed?.key === key ? moreFailed.message : null,
    loadMore,
    retry: () => setAttempt((n) => n + 1),
  };
}
