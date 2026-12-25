// 로그인 확인 한 번 (X-101, 3-1 공-6). proxy(proxy-session.ts)와 화면·서버 함수(current-account.ts)가 같이 쓴다.
// 로그인 서버가 답하지 않으면 정한 시간에 멈추고 '확인 못 함'으로 돌려준다. '로그인 안 함'과 다르다:
// 로그인 화면으로 보내도 거기서도 로그인할 수 없고, 로그인 쿠키는 그대로라 서버가 돌아오면 이어서 쓸 수 있다.

import 'server-only';

import {
  isAuthRetryableFetchError,
  type JwtPayload,
  type SupabaseClient,
} from '@supabase/supabase-js';

import { beforeStop } from '@/lib/timeout';

/**
 * proxy가 로그인 확인을 끝내지 못했다고 화면에 알리는 요청 머리글. 화면이 같은 확인을 다시 기다리지 않게 한다.
 * 손님이 직접 붙여 보내도 자기 화면이 확인 못 한 모습이 될 뿐이라 막지 않는다
 */
export const LOGIN_UNCHECKED_HEADER = 'x-login-unchecked';

export type LoginCheck =
  | { state: 'signed_in'; claims: JwtPayload }
  | { state: 'signed_out' }
  /** 로그인 서버가 답하지 않거나 고장 나서 누구인지 알 수 없다 */
  | { state: 'unchecked' };

/** 로그인 토큰을 확인하고 만료됐으면 갱신한다. auth는 같은 stop으로 만든 연결이어야 멈춘 뒤 요청을 더 보내지 않는다 */
export async function checkLogin(
  auth: Pick<SupabaseClient['auth'], 'getClaims'>,
  stop: AbortSignal,
): Promise<LoginCheck> {
  const result = await beforeStop(auth.getClaims(), stop);
  // 연결이 안 되거나 5xx면 라이브러리가 다시 시도할 수 있는 오류로 돌려준다. 토큰이 틀리거나 끝난 것(4xx)은 로그인 안 함이다
  if (result === null || isAuthRetryableFetchError(result.error)) {
    console.error('[auth] 로그인 확인을 끝내지 못했어요:', result?.error?.name ?? 'timeout');
    return { state: 'unchecked' };
  }
  const claims = result.data?.claims;
  return claims?.sub ? { state: 'signed_in', claims } : { state: 'signed_out' };
}
