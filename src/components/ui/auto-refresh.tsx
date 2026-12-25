'use client';

import { useEffect, useRef } from 'react';

import { watchForRefresh } from './refresh-watch';
import { useRefresh } from './use-refresh';

/**
 * 하루 종일 열어 두는 화면을 저절로 새로 읽는다(원장님 대시보드·예약 현황, 12/25 nnoinn). 아무것도 그리지 않고, 화면에 한 번 둔다.
 * 새 알림이 왔을 때(1분 안), 다른 탭·앱·화면에서 돌아왔을 때, 그리고 보이는 동안 5분마다 읽는다(refresh-watch.ts).
 * 창이 열려 있으면 닫힌 뒤에 읽는다. 고른 탭·필터와 적던 글은 그대로다. 화면 안내(NotificationToaster)가 있는 화면 틀에서만 동작한다
 */
export function AutoRefresh() {
  const refresh = useRefresh();
  // 앱 안의 다른 화면에 가면 이 화면은 지워지지 않고 숨는다. 돌아오면 effect만 다시 돈다
  const shown = useRef(false);

  useEffect(() => {
    const shownAgain = shown.current;
    shown.current = true;
    return watchForRefresh(() => refresh({ waitForOpen: true }), shownAgain);
  }, [refresh]);

  return null;
}
