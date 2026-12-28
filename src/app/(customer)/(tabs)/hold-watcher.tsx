'use client';

import { useEffect, useEffectEvent, useRef } from 'react';

import { useRefresh } from '@/components/ui/use-refresh';
import type { Result } from '@/lib/result';

import { type HoldCheck, watchHold } from './hold-watch';

/**
 * 다른 손님이 결제 중이던 매물이 풀리면 화면을 저절로 새로 읽는다(#1012 점검, 12/26 정찬형). 아무것도 그리지 않고,
 * 결제 중으로 보이는 동안에만 화면에 하나 둔다. 언제 묻는지는 hold-watch.ts에 있다.
 * 열려 있는 창(사진 크게 보기 등)이 있으면 닫힌 뒤에 읽고, 고른 값과 적던 글은 그대로다
 */
export function HoldWatcher({
  ask,
  onChanged,
}: {
  /** 풀렸는지 묻는 서버 함수 */
  ask: () => Promise<Result<HoldCheck>>;
  /** 새로 읽기 직전에 할 일(지난 실패 문구 지우기 등) */
  onChanged?: () => void;
}) {
  const refresh = useRefresh();
  // 앱 안의 다른 화면에 가면 이 화면은 지워지지 않고 숨는다. 돌아오면 effect만 다시 돈다
  const shown = useRef(false);
  // 화면이 다시 그려져도 확인을 처음부터 다시 시작하지 않고, 부를 때의 값을 쓴다
  const askNow = useEffectEvent(ask);
  const changed = useEffectEvent(() => {
    onChanged?.();
    return refresh({ waitForOpen: true });
  });

  useEffect(() => {
    const shownAgain = shown.current;
    shown.current = true;
    return watchHold({ ask: () => askNow(), changed: () => changed(), shownAgain });
  }, []);

  return null;
}
