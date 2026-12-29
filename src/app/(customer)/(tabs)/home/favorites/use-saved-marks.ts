'use client';

// 이 탭에서 저장한 하트와 [팔로우](C-209, C-211, SHOW-48). 규칙은 saved-marks.ts.
// 저장할 때마다 서버 함수가 화면을 새로 읽으면(refresh) Next.js가 뒤로 가기용으로 남겨 둔 화면까지 지워서, 매물 목록으로 돌아오면
// 맨 위로 가 있었다. 그래서 서버 함수는 저장만 하고, 옛 값이 남을 수 있는 화면이 이 기록을 보고 자기 부분만 맞춘다.
// - [팔로우] 버튼: 나중에 저장한 값을 보여 준다(useSavedMarks + valueNow)
// - 관심 화면의 두 목록, 홈의 팔로우한 샵 상자: 그 부분만 다시 읽는다(useFreshSource)
// 하트는 slot-interests.tsx의 저장소를 모든 화면이 같이 써서 따로 맞출 것이 없다

import { useEffect, useState, useSyncExternalStore } from 'react';

import type { Result } from '@/lib/result';

import { changedSince, type SavedMark, type SavedMarks, withMark } from './saved-marks';

// 화면 부품이 아니라 파일에 둔다. Next.js가 남겨 둔 화면과 같이 살아 있다가, 새로 고치면 같이 없어진다
const NOTHING_SAVED: SavedMarks = [];
let marks = NOTHING_SAVED;
const listeners = new Set<() => void>();

/** 저장이 끝나면 적어 둔다. 보이는 화면은 바로, 숨겨 둔 화면은 다시 보일 때 맞춰진다 */
export function rememberMark(mark: SavedMark) {
  marks = withMark(marks, mark);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useSavedMarks(): SavedMarks {
  return useSyncExternalStore(
    subscribe,
    () => marks,
    () => NOTHING_SAVED,
  );
}

type Source = { serverNow: string };
const newer = <T extends Source>(a: T, b: T) => (a.serverNow > b.serverNow ? a : b);

/**
 * 서버 화면이 준 것(source)을 쓰다가, 그 뒤에 이 탭에서 저장한 것이 있으면 reload로 다시 읽은 것을 쓴다.
 * 숨겨 둔 화면은 이펙트가 쉬고 있어서 다시 보일 때 읽는다. 읽지 못하면 보던 것을 그대로 두고 다음에 보일 때 다시 읽는다
 */
export function useFreshSource<T extends Source>(
  kind: SavedMark['kind'],
  source: T,
  /** 부품 밖에 둔 함수. 서버에 닿지 못하면(인터넷 끊김 등) null */
  reload: () => Promise<Result<T> | null>,
): T {
  const saved = useSavedMarks();
  const [reread, setReread] = useState(source);
  const shown = newer(reread, source);
  const outdated = changedSince(saved, kind, shown.serverNow);
  useEffect(() => {
    if (!outdated) return;
    void reload().then((result) => {
      if (result?.ok) setReread((prev) => newer(result.data, prev));
    });
  }, [outdated, saved, reload]);
  return shown;
}
