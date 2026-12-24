'use client';

import { useSyncExternalStore } from 'react';

import { buttonVariants } from '@/components/ui/button';

import { openInBrowserHref } from './open-in-browser';

/** 브라우저 이름은 바뀌지 않아서 지켜볼 것이 없다 */
const subscribeNothing = () => () => {};

/**
 * 카카오톡 안에서만 보이는 안내와 [다른 브라우저로 열기](#1012 손-1). 다른 브라우저에서는 아무것도 그리지 않는다.
 * 서버는 카카오톡 안인지 모르고, 화면이 열린 뒤 브라우저가 정한다. 그래서 간편 로그인 버튼 아래에 두어 버튼이 밀리지 않게 한다
 */
export function OpenInBrowserNotice() {
  const href = useSyncExternalStore(
    subscribeNothing,
    () => openInBrowserHref(navigator.userAgent, window.location.href),
    () => null,
  );
  if (!href) return null;
  return (
    <div className="flex flex-col gap-3 rounded-xl border p-4">
      <p className="text-sm">
        카카오톡 안에서는 구글로 로그인할 수 없어요.
        <br />
        다른 브라우저로 열면 보던 화면으로 이어져요.
      </p>
      <a
        href={href}
        className={buttonVariants({ variant: 'outline', size: 'lg', className: 'h-12 text-base' })}
      >
        다른 브라우저로 열기
      </a>
      <p className="text-xs text-muted-foreground">
        버튼이 안 되면 카카오톡 메뉴에서 크롬이나 사파리로 열어 주세요.
      </p>
    </div>
  );
}
