'use client';

// 매물 목록·지도의 주소창 ? 뒤 값(필터·정렬·검색어) 고르기 (#1012 손-7).
// 새 값은 서버의 새 화면이 온 뒤에야 주소창에 적힌다. 그사이 다른 것을 또 고르면 예전 값 위에 더해져 방금 고른 것이 풀렸다.
// 그래서 가려는 값을 한곳에 두고, 고르는 단추는 모두 그 값 위에서 고르고 바로 눌린 모양을 보여 준다

import { createContext, startTransition, useContext, useOptimistic } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';

type ListSearch = {
  /** ? 뒤 값. 바꾸는 중이면 가려는 값 */
  search: string;
  /** 값을 바꾸고 새 화면을 기다리는 중인지 */
  moving: boolean;
  hrefOf: (next: URLSearchParams) => string;
  /** 값을 바꾼다. 보던 자리와 뒤로 가기 기록은 그대로다. push(검색)면 맨 위로 가고, 뒤로 가면 앞의 목록이 나온다 */
  change: (next: URLSearchParams, push?: boolean) => void;
};

/** 매물 목록·지도 밖(홈의 검색 칸)이면 null */
export const ListSearchContext = createContext<ListSearch | null>(null);

export function useListSearch(): ListSearch {
  const value = useContext(ListSearchContext);
  if (!value) throw new Error('ListSearchProvider 안에서 써 주세요');
  return value;
}

export function ListSearchProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const shown = useSearchParams().toString();
  // 새 화면이 오거나 그 전에 다른 화면으로 가면 저절로 주소창 값으로 돌아온다
  const [going, setGoing] = useOptimistic({ search: shown, push: false });

  function hrefOf(next: URLSearchParams): string {
    const query = next.toString();
    return query ? `${pathname}?${query}` : pathname;
  }

  function change(next: URLSearchParams, push = false) {
    // 검색한 화면이 오기 전에 이어서 골라도 뒤로 가면 검색하기 전 목록이 나오게 한다
    const keepsBack = push || going.push;
    startTransition(() => {
      setGoing({ search: next.toString(), push: keepsBack });
      router[keepsBack ? 'push' : 'replace'](hrefOf(next), { scroll: keepsBack });
    });
  }

  return (
    <ListSearchContext value={{ ...going, moving: going.search !== shown, hrefOf, change }}>
      {children}
    </ListSearchContext>
  );
}
