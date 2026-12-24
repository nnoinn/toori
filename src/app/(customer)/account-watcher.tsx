'use client';

import { useEffect, useRef } from 'react';

import { watchAccount } from './account-watch';

/** 다른 탭에서 로그아웃하거나 계정을 바꾸면 이 탭을 새로 연다(#1012 49번, account-watch.ts). 아무것도 그리지 않는다 */
export function AccountWatcher({ userId }: { userId: string | null }) {
  const opened = useRef(false);
  useEffect(() => {
    const stop = watchAccount(userId, !opened.current);
    opened.current = true;
    return stop;
  }, [userId]);
  return null;
}
