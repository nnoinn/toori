// 샘플 계정 로그인(/dev/login)을 열지 정한다 (12/22 nnoinn). 로그인은 간편 로그인만 있어서 샘플 계정(@seed.test)으로는 들어갈 수 없다.
// 그래서 팀원이 화면을 시험할 때 쓰는 로그인 화면을 따로 두고, 아래 세 곳에서만 연다. 그 밖은 늘 닫혀 있다(운영 주소 toori.kr 포함).
// 화면만 숨기는 것으로는 막히지 않는다. 로그인시키는 서버 함수(src/app/dev/login/actions.ts)도 이 함수로 다시 확인한다.

import 'server-only';

import { hasSiteAccess, siteLockCode } from '@/lib/site-lock';

const SAMPLE_LOGIN_PATH = '/dev/login';

export function isSampleLoginOpen(): boolean {
  const vercelEnv = process.env.VERCEL_ENV;
  if (vercelEnv === 'production') return false;
  // Vercel 미리보기: 팀 접속 코드로 잠겨 있을 때만. 잠금이 꺼지면 주소를 아는 누구나 들어올 수 있어서 같이 닫는다
  if (vercelEnv === 'preview') return siteLockCode() !== null;
  // 내 컴퓨터의 개발 서버(npm run dev)와 E2E(운영과 같은 빌드에 로컬 Supabase)
  return (
    process.env.NODE_ENV === 'development' || isLocalAddress(process.env.NEXT_PUBLIC_SUPABASE_URL)
  );
}

/**
 * 샘플 계정으로 로그인시켜도 되는 요청인지. accessCookie는 팀 접속 코드를 넣으면 받는 입장 쿠키(SITE_ACCESS_COOKIE)다.
 * proxy가 화면을 막고 있어도 다시 본다. 서버 함수는 잠그지 않는 잠금 화면(/coming-soon) 주소로도 부를 수 있기 때문이다
 */
export function canUseSampleLogin(accessCookie: string | undefined): boolean {
  const code = siteLockCode();
  return isSampleLoginOpen() && (code === null || hasSiteAccess(accessCookie, code));
}

/** 로그인 화면에 다는 링크 주소. 닫힌 곳이면 null. next는 로그인하고 갈 화면이다 */
export function sampleLoginHref(next: string | null): string | null {
  if (!isSampleLoginOpen()) return null;
  return next ? `${SAMPLE_LOGIN_PATH}?${new URLSearchParams({ next })}` : SAMPLE_LOGIN_PATH;
}

/** 내 컴퓨터 안의 주소인지. 배포한 곳의 Supabase 주소는 이럴 수 없다 */
function isLocalAddress(url: string | undefined): boolean {
  if (!url || !URL.canParse(url)) return false;
  return ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname);
}
