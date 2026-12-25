// proxy에서 로그인 세션을 갱신한다(@supabase/ssr의 미들웨어 방식).
// 화면이 그려지기 전에 만료된 로그인 토큰을 새로 받아 쿠키에 저장해 둬야, Server Component가 같은 세션을 읽는다.

import 'server-only';

import { createServerClient } from '@supabase/ssr';
import { type NextRequest, NextResponse } from 'next/server';

import { fetchWithTimeout } from '@/lib/timeout';
import { AUTH_DOWN_ACTION_TIMEOUT_MS, AUTH_DOWN_WINDOW_MS, AUTH_TIMEOUT_MS } from '@/server/policy';

import { checkLogin, LOGIN_UNCHECKED_HEADER } from './login-check';
import { supabaseConfig } from './server';

/** 이 시각까지는 로그인 서버가 답하지 않는다고 본다. 서버 한 대가 기억하는 값이라 서버마다 한 번씩은 5초를 기다린다 */
let downUntil = 0;

/** 화면을 여는 요청(다시 시도 포함)은 늘 5초, 로그인 서버가 방금 답하지 않았으면 버튼·알림 요청(POST)만 짧게 기다린다 */
function waitMs(request: NextRequest): number {
  const isAction = request.method === 'POST';
  return isAction && Date.now() < downUntil ? AUTH_DOWN_ACTION_TIMEOUT_MS : AUTH_TIMEOUT_MS;
}

/**
 * 세션을 갱신하고, 갱신된 쿠키를 담은 응답과 로그인한 사람의 id(없으면 null)를 돌려준다.
 * 로그인 서버가 정한 시간(waitMs) 안에 답하지 않으면 unchecked이고, 로그인 쿠키는 그대로 둔 채 화면에도 알린다(LOGIN_UNCHECKED_HEADER)
 */
export async function refreshSession(
  request: NextRequest,
): Promise<{ response: NextResponse; userId: string | null; unchecked: boolean }> {
  const limitMs = waitMs(request);
  const stop = AbortSignal.timeout(limitMs);
  let response = NextResponse.next({ request });
  const { url, key } = supabaseConfig();
  const supabase = createServerClient(url, key, {
    global: { fetch: fetchWithTimeout(limitMs, stop) },
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll(cookiesToSet, headers) {
        // 이번 요청의 화면도 새 토큰을 읽게 요청 쿠키를 바꾸고, 브라우저에 저장하게 응답 쿠키도 쓴다
        for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of cookiesToSet) {
          response.cookies.set(name, value, options);
        }
        for (const [name, value] of Object.entries(headers ?? {}))
          response.headers.set(name, value);
      },
    },
  });
  // 토큰을 확인하면서 만료됐으면 갱신한다. 이 사이에 다른 코드를 넣지 않는다(@supabase/ssr 안내)
  const login = await checkLogin(supabase.auth, stop);
  if (login.state === 'unchecked') {
    // 짧게 기다린 것으로는 다시 늘리지 않는다. 느리게라도 답하는 서버를 계속 답하지 않는다고 볼 수 있다
    if (limitMs === AUTH_TIMEOUT_MS) downUntil = Date.now() + AUTH_DOWN_WINDOW_MS;
    const headers = new Headers(request.headers);
    headers.set(LOGIN_UNCHECKED_HEADER, '1');
    return { response: NextResponse.next({ request: { headers } }), userId: null, unchecked: true };
  }
  const userId = login.state === 'signed_in' ? login.claims.sub : null;
  return { response, userId, unchecked: false };
}
