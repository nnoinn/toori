// proxy의 1차 확인 규칙 (#47 3장). 로그인 세션과 account_mode 쿠키만 보고, DB는 보지 않는다.
// 2차 확인은 화면의 ensure…Page()와 서버 함수의 require…()가 DB를 보고 한다.

import type { AccountMode } from './account-mode';
import {
  ADMIN_LOGIN_PATH,
  DEFAULT_NEXT,
  isOwnerInvitePath,
  loginPath,
  OWNER_JOIN_PATH,
} from './paths';

export type ProxyDecision =
  { type: 'next' } | { type: 'redirect'; to: string } | { type: 'not_found' };

const NEXT: ProxyDecision = { type: 'next' };

/** 주소가 base이거나 그 아래인지. 예: under('/admin/login', '/admin')은 참, under('/administrator', '/admin')은 거짓 */
export function under(pathname: string, base: string): boolean {
  return pathname === base || pathname.startsWith(`${base}/`);
}

export function decideProxy({
  pathname,
  search,
  loggedIn,
  mode,
}: {
  pathname: string;
  search: string;
  loggedIn: boolean;
  mode: AccountMode;
}): ProxyDecision {
  const here = `${pathname}${search}`;

  // 원장님 가입: 원장님 모드로 로그인했으면 원장님 계정이 없어도 들어온다
  if (under(pathname, OWNER_JOIN_PATH)) {
    return loggedIn && mode === 'owner'
      ? NEXT
      : { type: 'redirect', to: loginPath('owner', OWNER_JOIN_PATH) };
  }
  // 초대 받기(S-415): 로그인만 했으면 들어온다. 고객으로 들어와 있으면 화면이 "원장님 쪽으로 로그인해야 받을 수 있어요"를 안내한다.
  // 로그인하지 않았으면 원장님 쪽이 골라진 로그인 화면으로 보내고, 로그인하면 이 주소로 돌아온다(MEMBER-02)
  if (isOwnerInvitePath(pathname)) {
    return loggedIn ? NEXT : { type: 'redirect', to: loginPath('owner', here) };
  }
  // 그 밖의 원장님 화면: 원장님 모드로 로그인해야 들어온다
  if (under(pathname, '/owner')) {
    return loggedIn && mode === 'owner' ? NEXT : { type: 'redirect', to: loginPath('owner', here) };
  }
  // 운영자 입구: 누구나 열 수 있고, 이미 운영자로 들어와 있으면 운영자 화면으로 보낸다(#372 2장)
  if (under(pathname, ADMIN_LOGIN_PATH)) {
    return loggedIn && mode === 'admin' ? { type: 'redirect', to: DEFAULT_NEXT.admin } : NEXT;
  }
  // 그 밖의 운영자 화면: 운영자 모드가 아니면(고객·원장님으로 들어와 있어도) 운영자 입구로 보낸다.
  // 운영자 권한(is_admin)은 DB를 봐야 해서 ensureAdminPage가 본다
  if (under(pathname, '/admin')) {
    return loggedIn && mode === 'admin' ? NEXT : { type: 'redirect', to: loginPath('admin', here) };
  }
  return NEXT;
}
