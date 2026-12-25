// 전체 점검 때 프록시가 무엇을 막고 무엇을 열어 두는지(A-117, #881). DB·환경변수 없이 주소만 본다.
//
// 늘 열어 두는 것: 운영자 화면과 운영자 로그인(로그인 처리 주소 포함), PG 결제 웹훅.
// 웹훅(/api/webhooks/)과 예약 작업(/api/cron/, 스스로 쉰다)은 프록시가 아예 돌지 않게 src/proxy.ts의 matcher에서 뺐다.
// 여기서도 열어 두어, matcher를 고치다 실수해도 결제 결과를 계속 받는다.
// 새 API 주소를 만들면 tests/config/maintenance-full.test.ts에 점검 때 어떻게 할지 적는다

import { parseAccountMode } from '@/server/auth/account-mode';
import { DEFAULT_NEXT } from '@/server/auth/paths';
import { under } from '@/server/auth/proxy-rules';

const API = '/api';
const AUTH_CALLBACK = '/api/auth/callback';
/** 네이버 로그인 때 Supabase 서버가 부른다. 어느 계정으로 들어오는지 알 수 없고 DB를 쓰지 않아서 열어 둔다 */
const NAVER_USERINFO = '/api/auth/naver/userinfo';
const OUTSIDE_PROXY = ['/api/webhooks', '/api/cron'];

export function isApiPath(pathname: string): boolean {
  return under(pathname, API);
}

/**
 * 전체 점검 때 이 요청에 무엇으로 답할지.
 * - open: 평소처럼 지나간다
 * - page: 점검 안내 화면(사람이 주소를 열었다)
 * - json: 문구만 담은 503(서버 API). 코드가 받는 답이라 안내 화면을 보내지 않는다
 * - text: 글자로만 된 503(화면에서 부른 서버 함수). Next.js가 text/plain 답의 글자만 부른 화면에 넘긴다(#1053)
 */
export type FullMaintenanceAnswer = 'open' | 'page' | 'json' | 'text';

export function fullMaintenanceAnswer({
  pathname,
  search,
  method,
  accept,
  serverAction,
}: {
  pathname: string;
  search: string;
  method: string;
  accept: string | null;
  /** 화면에서 부른 서버 함수인지(next-action 머리글) */
  serverAction: boolean;
}): FullMaintenanceAnswer {
  if (under(pathname, DEFAULT_NEXT.admin)) return 'open';
  if (pathname === NAVER_USERINFO || OUTSIDE_PROXY.some((base) => under(pathname, base))) {
    return 'open';
  }
  // 로그인을 마치고 돌아오는 주소는 하나라서, 운영자 입구에서 시작한 로그인만 통과시킨다
  if (pathname === AUTH_CALLBACK && loginModeOf(search) === 'admin') return 'open';

  if (method !== 'GET' && method !== 'HEAD') return serverAction ? 'text' : 'json';
  // 로그인 처리·광고 누르기처럼 브라우저가 주소로 여는 API는 글자 대신 안내 화면을 보여 준다
  const opensInBrowser = accept?.includes('text/html') ?? false;
  return isApiPath(pathname) && !opensInBrowser ? 'json' : 'page';
}

function loginModeOf(search: string) {
  return parseAccountMode(new URLSearchParams(search).get('mode'));
}
