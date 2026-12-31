'use client';

import { useEffect, useRef } from 'react';

import { watchAccount } from './account-watch';

/** 다른 탭에서 로그아웃하거나 계정을 바꾸면 이 탭을 새로 연다(#1012 49번, account-watch.ts). 아무것도 그리지 않는다 */
export function AccountWatcher({ account }: { account: string | null }) {
  // 숨었다가 다시 보인 틀은 같은 값으로 다시 온다. 값이 처음이거나 달라졌을 때만 서버에서 방금 받은 것이다
  const received = useRef<string | null>(undefined);
  useEffect(() => {
    const justReceived = received.current !== account;
    received.current = account;
    return watchAccount(account, justReceived);
  }, [account]);
  return null;
}
