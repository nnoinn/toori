'use server';

// 로그인 시작·로그아웃·계정 전환 (X-101, C-101, #47 3장). 로그인 화면(정찬형)과 내 정보 화면에서 부른다.
// 카카오·구글·네이버 로그인을 마치고 돌아오는 처리는 src/app/api/auth/callback/route.ts가 한다.

import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { z } from 'zod';

import { getDb } from '@/db';
import { fail, ok, type Result } from '@/lib/result';
import { safeNextPath } from '@/lib/safe-next';
import { beforeStop } from '@/lib/timeout';
import { AUTH_TIMEOUT_MS } from '@/server/policy';
import { createSupabaseServerClient } from '@/server/supabase/server';

import {
  ACCOUNT_MODE_COOKIE,
  ACCOUNT_MODE_COOKIE_OPTIONS,
  ACCOUNT_MODES,
  type AccountMode,
  hasAccountFor,
  SWITCHABLE_ACCOUNT_MODES,
} from './account-mode';
import { MARKETING_NOTICE_COOKIE } from './consent-notice';
import { loadAccount } from './current-account';
import { DEFAULT_NEXT } from './paths';
import { requireSessionUser } from './require';

const PROVIDERS = ['kakao', 'google', 'naver'] as const;

/**
 * Supabase에 넘기는 제공자 이름. 카카오·구글은 Supabase 기본 제공자이고, 네이버는 커스텀 OAuth 제공자다(W21, 기술 가이드 3-3).
 * custom:naver는 nnoinn이 Supabase 대시보드에 만든다(UserInfo URL은 /api/auth/naver/userinfo)
 */
const SUPABASE_PROVIDER = {
  kakao: 'kakao',
  google: 'google',
  naver: 'custom:naver',
} as const satisfies Record<(typeof PROVIDERS)[number], string>;

const signInSchema = z.object({
  provider: z.enum(PROVIDERS),
  mode: z.enum(ACCOUNT_MODES),
  next: z.string().optional(),
});

/**
 * 카카오·구글·네이버 로그인 화면으로 보낸다. 로그인을 마치면 /api/auth/callback으로 돌아와서 mode·next대로 처리한다.
 * 성공하면 돌아오지 않고(redirect), 시작하지 못했을 때만 실패 결과를 돌려준다
 */
export async function signInWithProvider(input: {
  provider: (typeof PROVIDERS)[number];
  mode: AccountMode;
  next?: string;
}): Promise<Result<never>> {
  const parsed = signInSchema.safeParse(input);
  if (!parsed.success) return fail('INVALID_INPUT', '로그인 방법을 다시 골라 주세요');
  const { provider, mode } = parsed.data;
  const next = safeNextPath(parsed.data.next, DEFAULT_NEXT[mode]);

  // 돌아올 주소는 지금 사이트 주소로 만든다. Supabase가 등록된 주소(로컬·운영·미리보기)만 받아 준다
  const origin = (await headers()).get('origin');
  if (!origin) return fail('LOGIN_UNAVAILABLE', LOGIN_UNAVAILABLE_MESSAGE);

  const supabase = await createSupabaseServerClient();
  // provider: 로그인을 마치면 콜백이 이 기기의 "최근 로그인" 방식으로 기억한다(recent-provider.ts)
  const back = new URLSearchParams({ mode, next, provider });
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: SUPABASE_PROVIDER[provider],
    options: { redirectTo: `${origin}/api/auth/callback?${back}` },
  });
  if (error || !data.url) {
    console.error('[auth] 간편 로그인 시작 실패:', error?.name ?? 'no url');
    return fail('LOGIN_UNAVAILABLE', LOGIN_UNAVAILABLE_MESSAGE);
  }
  redirect(data.url);
}

const LOGIN_UNAVAILABLE_MESSAGE = '로그인을 시작하지 못했어요. 잠시 후 다시 시도해 주세요';

/** Supabase 로그인 쿠키(sb-…-auth-token). 길면 .0, .1로 나뉜다 */
const LOGIN_COOKIE = /^sb-.+-auth-token(\.\d+)?$/;

/**
 * 로그아웃. 이 브라우저의 로그인만 끝낸다(다른 기기는 그대로). 화면은 성공하면 홈으로 보낸다.
 * 로그인 서버가 답하지 않거나 실패해도 이 브라우저의 로그인 쿠키는 지우고 성공으로 돌려준다(AUTH-26). 라이브러리도 서버에 알리기 전에
 * 쿠키를 먼저 지워서, 실패로 돌려주면 이미 로그아웃된 사람에게 로그아웃하지 못했다고 안내하게 된다
 */
export async function signOut(): Promise<Result<null>> {
  // 토큰이 만료됐으면 로그아웃하기 전에 갱신하느라 여러 번 다시 시도한다. 모두 합쳐 AUTH_TIMEOUT_MS까지만 기다린다
  const stop = AbortSignal.timeout(AUTH_TIMEOUT_MS);
  const supabase = await createSupabaseServerClient(stop);
  const signedOut = await beforeStop(supabase.auth.signOut({ scope: 'local' }), stop);
  const store = await cookies();
  store.delete(ACCOUNT_MODE_COOKIE);
  store.delete(MARKETING_NOTICE_COOKIE);
  if (!signedOut || signedOut.error) {
    console.error(
      '[auth] 로그인 서버에 로그아웃을 알리지 못했어요:',
      signedOut?.error?.name ?? 'timeout',
    );
    for (const { name } of store.getAll()) if (LOGIN_COOKIE.test(name)) store.delete(name);
  }
  return ok(null);
}

/**
 * 고객 계정과 원장님 계정 사이를 바꾼다(WRONG_MODE일 때 '계정 바꾸기' 버튼 등).
 * hasAccount가 false면 화면이 가입 화면(고객 /join, 원장님 /owner/join)으로 보낸다. 샵이 없는 원장님 쪽 계정은 true이고,
 * 원장님 화면이 고르는 화면(/owner/start)으로 보낸다(S-415)
 */
export async function switchAccountMode(
  mode: AccountMode,
): Promise<Result<{ mode: AccountMode; hasAccount: boolean }>> {
  // 운영자 모드로는 바꿀 수 없다. 운영자 입구(/admin/login)로 로그인해야 한다(#372 1장)
  const parsed = z.enum(SWITCHABLE_ACCOUNT_MODES).safeParse(mode);
  if (!parsed.success) return fail('INVALID_INPUT', '바꿀 계정을 다시 골라 주세요');
  const signedIn = await requireSessionUser();
  if (!signedIn.ok) return signedIn;
  const { userId } = signedIn.data;

  (await cookies()).set(ACCOUNT_MODE_COOKIE, parsed.data, ACCOUNT_MODE_COOKIE_OPTIONS);
  const account = await loadAccount(getDb(), userId, parsed.data);
  return ok({ mode: parsed.data, hasAccount: hasAccountFor(account, parsed.data) });
}
