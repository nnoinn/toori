// 입점 신청을 적던 중에 새로 고침하거나 창을 닫으면 나갈지 브라우저가 묻게 하기(#1034 98번, 12/31 nnoinn). 칸이 많은 입점 신청에서만 쓴다.
// 창의 모양과 문구는 브라우저가 정하고 우리가 바꿀 수 없다. 화면을 한 번도 누르지 않았으면 브라우저가 묻지 않는다

import { SIGNED_IN_USER_KEY } from '@/components/ui/account-watch';

/** 브라우저 탭(window)에서 쓰는 것만. 테스트는 가짜 탭을 넘긴다 */
type Tab = {
  readonly localStorage: Pick<Storage, 'getItem'>;
  addEventListener(type: string, listener: (event: Event) => void): void;
  removeEventListener(type: string, listener: (event: Event) => void): void;
};

/** 이 브라우저에서 지금 로그인한 계정(account-watch.ts가 적는다). 저장소를 쓸 수 없으면 null */
function signedInAccount(tab: Tab): string | null {
  try {
    return tab.localStorage.getItem(SIGNED_IN_USER_KEY);
  } catch {
    return null;
  }
}

/**
 * 이 탭을 떠나기 전에 묻게 한다. 그만 물을 때 부를 함수를 돌려준다.
 * 다른 탭에서 로그아웃하거나 계정을 바꾸면 이 탭이 스스로 새로 열리는데(watchAccount, AUTH-25), 그때는 묻지 않는다.
 * 물어서 남게 하면 앞 계정이 적던 것을 지금 계정으로 신청할 수 있다
 */
export function askBeforeLeave(tab: Tab = window): () => void {
  const account = signedInAccount(tab);
  const ask = (event: Event) => {
    if (signedInAccount(tab) === account) event.preventDefault();
  };
  tab.addEventListener('beforeunload', ask);
  return () => tab.removeEventListener('beforeunload', ask);
}
