// 열어 둔 다른 탭에서 로그인이 바뀌었는지 보기(#1012 49번, 정찬형). 고객·원장님·운영자 화면 틀의 AccountWatcher가 쓴다(#1055).
// 탭 하나에서 로그아웃하거나 다른 계정으로 로그인하면, 열어 둔 다른 탭에는 앞 계정의 이름·예약이 그대로 보였다. 그 탭의 내 정보에서
// [저장]을 누르면 앞 계정의 이름과 연락처가 지금 계정에 저장됐다(서버는 지금 로그인만 본다).
// 그래서 새로 연 탭이 누구로 로그인했는지 이 기기에 적고, 적힌 사람이 달라진 탭은 새로 연다. 로그인해야 보는 화면은 로그인 화면으로
// 가고, 계정이 바뀌었으면 지금 계정의 화면이 열린다. 서버에는 묻지 않는다. 한쪽 화면 틀에만 있으면 다른 쪽에서 바꾼 로그인을 모르므로
// 세 틀에 모두 둔다.
// 같은 사람의 고객 계정과 원장님 계정은 로그인 정보가 하나라서, 어느 쪽으로 들어왔는지도 같이 적는다. 로그인 화면의 [고객으로 계속하기]는
// 로그아웃하지 않고 쪽만 바꿔서, 사람만 보면 원장님 탭이 그대로 남고 거기서 누른 버튼이 모두 막혔다(#1034 99번)

import type { AccountMode } from '@/server/auth/account-mode';

/** 이 브라우저에서 지금 로그인한 계정(signedInAs의 값). 로그아웃했으면 빈 글자. 두는 곳은 localStorage다 */
export const SIGNED_IN_USER_KEY = 'toori:signed-in-user';

/** 저장소에 적는 값: 로그인한 사람(profiles.id)과 들어온 쪽. 같은 사람이어도 고객·원장님·운영자 쪽이 다르면 다른 계정으로 본다 */
export const signedInAs = ({ userId, mode }: { userId: string; mode: AccountMode }) =>
  `${userId}:${mode}`;

/** 다시 볼 때. 다른 탭이 값을 바꿈, 뒤로 가기로 화면이 되살아남(알림을 받지 못했다), 잠든 탭이 다시 보임 */
const CHECK_EVENTS = ['storage', 'pageshow', 'visibilitychange'];

/** 브라우저 탭(window)에서 쓰는 것만. 테스트는 가짜 탭을 넘긴다 */
type Tab = {
  readonly localStorage: Pick<Storage, 'getItem' | 'setItem'>;
  readonly location: Pick<Location, 'reload'>;
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
};

/**
 * 이 탭의 로그인을 적고, 다른 탭에서 바뀌면 이 탭을 새로 연다. 그만 볼 때 부를 함수를 돌려준다.
 * account: signedInAs의 값. 로그인하지 않았으면 null.
 * justReceived: 서버에서 방금 받은 값인지(탭을 새로 열었거나 이 탭에서 계정을 바꿨다). 그때만 적는다. 앱 안에서 화면을 옮겨 돌아온
 * 틀이 적으면 예전 계정을 다시 적을 수 있다
 */
export function watchAccount(
  account: string | null,
  justReceived: boolean,
  tab: Tab = window,
): () => void {
  const stop = () => CHECK_EVENTS.forEach((type) => tab.removeEventListener(type, check));
  function check() {
    try {
      if (tab.localStorage.getItem(SIGNED_IN_USER_KEY) !== account) tab.location.reload();
    } catch {
      // 저장소를 쓸 수 없는 브라우저에서는 보지 않는다
    }
  }
  try {
    if (justReceived) tab.localStorage.setItem(SIGNED_IN_USER_KEY, account ?? '');
  } catch {
    return stop;
  }
  // 로그인하지 않은 탭에는 앞 계정의 정보가 없다. 적던 것이 있을 수 있어 그대로 둔다
  if (account === null) return stop;
  check();
  CHECK_EVENTS.forEach((type) => tab.addEventListener(type, check));
  return stop;
}
