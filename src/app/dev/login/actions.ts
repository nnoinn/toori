'use server';

// 샘플 계정으로 로그인 (/dev/login, 12/22 nnoinn). 간편 로그인을 거치지 않으므로 여는 곳을 서버에서 다시 확인하고,
// 화면이 보낸 이름은 샘플 계정 목록에 있는 것만 받는다. 이메일을 받지 않아서 진짜 계정으로는 들어갈 수 없다.
// PR 스크린샷(scripts/pr-screenshot.mjs)과 E2E(tests/e2e/support/seed.ts)가 시드 계정으로 로그인하는 방법과 같다:
// 관리 기능으로 한 번 쓰는 로그인 값을 만들고(메일은 보내지 않는다) 바로 확인해서 세션 쿠키를 받는다.

import { eq } from 'drizzle-orm';
import { cookies } from 'next/headers';
import { z } from 'zod';

import { nextForMode, readNextParam } from '@/app/(customer)/(focus)/login/login-params';
import { getDb } from '@/db';
import { profiles } from '@/db/schema';
import { fail, ok, type Result } from '@/lib/result';
import { SITE_ACCESS_COOKIE } from '@/lib/site-lock';
import { ACCOUNT_MODE_COOKIE, ACCOUNT_MODE_COOKIE_OPTIONS } from '@/server/auth/account-mode';
import { MARKETING_NOTICE_COOKIE } from '@/server/auth/consent-notice';
import { loadAccount } from '@/server/auth/current-account';
import { afterLoginPath } from '@/server/auth/paths';
import { canUseSampleLogin } from '@/server/auth/sample-login';
import { createSupabaseAdminClient } from '@/server/supabase/admin';
import { createSupabaseServerClient } from '@/server/supabase/server';

import { findSampleAccount } from './sample-accounts';

const inputSchema = z.object({ key: z.string(), next: z.string().nullish() });

const LOGIN_FAILED_MESSAGE = '로그인하지 못했어요. 잠시 후 다시 시도해 주세요';

/** 성공하면 갈 주소를 돌려준다. 화면이 그 주소를 새로 열어서 앞 계정의 화면이 남지 않게 한다 */
export async function signInWithSampleAccount(input: {
  key: string;
  next?: string | null;
}): Promise<Result<{ to: string }>> {
  const store = await cookies();
  if (!canUseSampleLogin(store.get(SITE_ACCESS_COOKIE)?.value)) {
    return fail('SAMPLE_LOGIN_CLOSED', '이 주소에서는 샘플 계정으로 로그인할 수 없어요');
  }

  const parsed = inputSchema.safeParse(input);
  const account = parsed.success ? findSampleAccount(parsed.data.key) : null;
  if (!parsed.success || !account) return fail('INVALID_INPUT', '샘플 계정을 다시 골라 주세요');

  // 없는 이메일로 로그인 값을 만들면 로그인 정보가 새로 생겨서 먼저 확인한다
  const db = getDb();
  const [profile] = await db
    .select({ id: profiles.id })
    .from(profiles)
    .where(eq(profiles.email, account.email));
  if (!profile) {
    return fail(
      'SAMPLE_ACCOUNT_MISSING',
      '개발 DB에 아직 없는 계정이에요. 현동훈이나 강규민에게 시드를 넣어 달라고 해 주세요',
    );
  }

  const link = await createSupabaseAdminClient().auth.admin.generateLink({
    type: 'magiclink',
    email: account.email,
  });
  if (link.error) {
    console.error('[sample-login] 로그인 값 만들기 실패:', link.error.name);
    return fail('LOGIN_FAILED', LOGIN_FAILED_MESSAGE);
  }
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.verifyOtp({
    type: 'magiclink',
    token_hash: link.data.properties.hashed_token,
  });
  if (error) {
    console.error('[sample-login] 로그인 세션 만들기 실패:', error.name);
    return fail('LOGIN_FAILED', LOGIN_FAILED_MESSAGE);
  }

  store.set(ACCOUNT_MODE_COOKIE, account.mode, ACCOUNT_MODE_COOKIE_OPTIONS);
  // 앞 계정이 남긴 동의 안내가 샘플 계정 화면에 뜨지 않게 로그아웃할 때처럼 지운다
  store.delete(MARKETING_NOTICE_COOKIE);
  const next = nextForMode(account.mode, readNextParam(parsed.data.next ?? undefined));
  return ok({
    to: afterLoginPath(await loadAccount(db, profile.id, account.mode), account.mode, next),
  });
}
