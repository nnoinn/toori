'use client';

import { useEffect, useRef } from 'react';
import { useRefresh } from '@/components/ui/use-refresh';

/**
 * 떠났다가 돌아오면(뒤로 가기 등) 이 화면을 서버에서 다시 읽는다(#1012).
 *
 * Next.js는 떠난 화면을 숨겨 두었다가 뒤로 가기 때 그대로 다시 보여 준다(기술 가이드 2장 "떠났다 돌아온 화면").
 * 그래서 예약 상세에서 취소·합의 동의를 한 뒤 완료 창을 닫지 않고 뒤로 가면 목록이 예전 그대로였다(취소한 예약이
 * '예정'에 남음). 숨겨지면 이펙트가 정리되고 다시 보이면 다시 돌아서, 다시 돌 때만 새로 읽는다(처음 열 때는 읽지 않는다).
 * 사람이 누르지 않았는데 읽어서, 열려 있는 창이 있으면 닫힌 뒤에 읽는다(use-refresh.ts)
 */
export function RefreshOnReturn() {
  const refresh = useRefresh();
  const hidden = useRef(false);
  const marking = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    // 개발 서버의 StrictMode는 이펙트를 정리하자마자 다시 돌린다. 그때는 숨겨진 것이 아니라서 숨김 표시를 거둔다
    clearTimeout(marking.current);
    if (hidden.current) {
      hidden.current = false;
      void refresh({ waitForOpen: true });
    }
    return () => {
      marking.current = setTimeout(() => {
        hidden.current = true;
      }, 0);
    };
  }, [refresh]);
  return null;
}
