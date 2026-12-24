'use client';

// 이 브라우저(localStorage)에만 남기는 기록을 화면에서 읽고 바꾼다. 튜토리얼(S-412)과 대시보드의 '나갔어요' 안내(S-415)가 쓴다.
// 같은 탭에서 바꾸면 이 파일의 알림으로, 다른 탭에서 바꾸면 브라우저의 storage 알림으로 다시 그린다.
// 저장소가 막혀 있으면(사생활 보호 모드 등) 이 탭에서만 기억한다.

import { useSyncExternalStore } from 'react';

const CHANGE_EVENT = 'toori:owner-browser-record-change';

/** 저장소가 막혔을 때 이 탭에서만 쓰는 기록 */
const fallback = new Map<string, string>();

function subscribe(onChange: () => void) {
  window.addEventListener('storage', onChange);
  window.addEventListener(CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener('storage', onChange);
    window.removeEventListener(CHANGE_EVENT, onChange);
  };
}

export function readBrowserRecord(key: string): string | null {
  try {
    return localStorage.getItem(key) ?? fallback.get(key) ?? null;
  } catch {
    return fallback.get(key) ?? null;
  }
}

/** null이면 지운다 */
export function writeBrowserRecord(key: string, raw: string | null) {
  try {
    if (raw === null) localStorage.removeItem(key);
    else localStorage.setItem(key, raw);
    fallback.delete(key);
  } catch {
    if (raw === null) fallback.delete(key);
    else fallback.set(key, raw);
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

/** 기록이 없으면 null. 서버에서 그릴 때와 처음 그릴 때는 아직 모르므로 undefined다 */
export function useBrowserRecord(key: string): string | null | undefined {
  return useSyncExternalStore(
    subscribe,
    () => readBrowserRecord(key),
    () => undefined,
  );
}
