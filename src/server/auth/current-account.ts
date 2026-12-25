// 지금 들어온 사람 확인 (X-101, 연결 #2, Issue #47 1장). 서버에서만 부른다.
// Supabase 로그인 세션으로 누구인지 확인하고, account_mode 쿠키로 어느 계정으로 들어왔는지 본다.
// 쿠키만 믿지 않고 DB에서 계정을 다시 읽는다. 탈퇴한 고객·원장님 계정은 없는 것으로 본다.
// 원장님 쪽 계정의 샵과 역할은 끝나지 않은 샵 연결(shop_members)에서 읽는다(S-415, 연결 32). 원장님이 매니저를 켜고 끄거나
// 내보내면 다시 로그인하지 않아도 다음 요청부터 바뀐다.
//
// 화면에서 부를 때: 요청마다 다른 값이라 정적 화면에 미리 그려 둘 수 없다(Cache Components).
// 레이아웃·페이지 맨 위에서 기다리지 말고 <Suspense> 안의 서버 컴포넌트에서 부른다.
//
// 로그인 서버가 답하지 않으면 정한 시간(AUTH_TIMEOUT_MS)에 멈추고 '확인 못 함'(unchecked)이 된다(3-1 공-6). '로그인 안 함'과 다르다.
// - 누구나 보는 화면(홈·매물): getCurrentAccount. 확인 못 했으면 null이라 로그인하지 않은 모습으로 열린다
// - 로그인 안 했으면 로그인 화면으로 보내거나 로그아웃으로 다루는 화면: getCheckedAccount. 확인 못 했으면 던져서 오류 화면이 나온다
// - 서버 함수: requireAccount·requireSessionUser와 require…()(require.ts). 확인 못 했으면 LOGIN_UNCHECKED로 실패한다

import 'server-only';

import { and, eq, isNull } from 'drizzle-orm';
import { cookies, headers } from 'next/headers';
import { connection } from 'next/server';
import { cache } from 'react';

import { getDb } from '@/db';
import { customers, designers, owners, profiles, shopMembers } from '@/db/schema';
import type { ShopActorRole } from '@/db/schema/members';
import { identityHashOf } from '@/server/accounts/identity';
import { AUTH_TIMEOUT_MS } from '@/server/policy';
import { checkLogin, LOGIN_UNCHECKED_HEADER } from '@/server/supabase/login-check';
import { createSupabaseServerClient } from '@/server/supabase/server';

import { ACCOUNT_MODE_COOKIE, type AccountMode, parseAccountMode } from './account-mode';

export type { AccountMode } from './account-mode';

export type CurrentAccount = {
  /** profiles.id (= Supabase 로그인 사용자 ID) */
  userId: string;
  /** 로그인 이메일. 두 계정이 모두 탈퇴하고 30일이 지나면 지우는데(#154) 그때는 로그인 정보도 지워서 로그인할 수 없다 */
  email: string | null;
  /** 로그인 때 고른 계정 종류. 없으면 'customer' */
  mode: AccountMode;
  /** 고객 계정이 있으면 */
  customerId: string | null;
  /** 원장님 쪽 계정이 있으면. 원장님뿐 아니라 초대받은 서브관리자(디자이너·매니저)도 있다(S-415) */
  ownerId: string | null;
  /**
   * 지금 연결된 샵(한 계정에 하나). 서브관리자도 값이 있으니 이 값만 보고 원장님이라고 판단하지 않는다(shopRole을 본다).
   * 나왔거나 내보내진 계정은 ownerId만 있고 null이다(샵이 없는 원장님 쪽 계정)
   */
  shopId: string | null;
  /** 그 샵에서의 역할. 디자이너이면서 매니저면 manager다. 샵이 없으면 null */
  shopRole: ShopActorRole | null;
  /** 연결된 디자이너(서브관리자만). 원장님과 매니저만인 계정은 null */
  designer: { id: string; name: string } | null;
  /** profiles.is_admin */
  isAdmin: boolean;
};

/** 지금 들어온 사람과, 로그인 서버가 답하지 않아 확인하지 못했는지. 한 화면 안에서 여러 번 불러도 한 번만 읽는다 */
export const checkCurrentAccount = cache(
  async (): Promise<{ account: CurrentAccount | null; unchecked: boolean }> => {
    const { user, unchecked } = await checkSessionUser();
    if (!user) return { account: null, unchecked };
    const mode = parseAccountMode((await cookies()).get(ACCOUNT_MODE_COOKIE)?.value);
    return { account: await loadAccount(getDb(), user.userId, mode), unchecked: false };
  },
);

/** 로그인 안 했거나 확인하지 못했으면 null. 둘을 나눠야 하면 getCheckedAccount나 requireAccount를 쓴다 */
export async function getCurrentAccount(): Promise<CurrentAccount | null> {
  return (await checkCurrentAccount()).account;
}

/** 로그인 확인을 끝내지 못했다. 화면에서 던지면 [다시 시도]가 있는 오류 화면(error.tsx)이 나온다 */
export class LoginUncheckedError extends Error {
  constructor() {
    super('로그인 확인을 끝내지 못했어요');
    this.name = 'LoginUncheckedError';
  }
}

/** 로그인 안 했으면 null, 확인하지 못했으면 LoginUncheckedError. null이면 로그인 화면으로 보내는 화면이 쓴다 */
export async function getCheckedAccount(): Promise<CurrentAccount | null> {
  const { account, unchecked } = await checkCurrentAccount();
  if (unchecked) throw new LoginUncheckedError();
  return account;
}

export type SessionUser = {
  /** 로그인 토큰의 서명을 확인한 값이라 믿을 수 있다 */
  userId: string;
  /** 간편 로그인 프로필 이름(카카오 닉네임·구글 이름). 고객 가입 때 처음 닉네임으로 쓴다(C-103에서 바꿀 수 있다) */
  name: string | null;
};

/** 로그인 세션의 사용자. 로그인 안 했거나 확인하지 못했으면 null */
export async function getSessionUser(): Promise<SessionUser | null> {
  return (await checkSessionUser()).user;
}

type SessionUserCheck = { user: SessionUser | null; unchecked: boolean };

/** 로그인 세션의 사용자와, 로그인 서버가 답하지 않아 확인하지 못했는지 */
export const checkSessionUser = cache(async (): Promise<SessionUserCheck> => {
  // 토큰 만료를 확인하느라 지금 시각을 읽는다. 쿠키만 읽으면 미리 그리는 단계(Partial Prefetching)에서도 돌 수 있어서,
  // 실제 요청이 올 때까지 기다린 뒤에 확인한다(Cache Components의 Date.now() 오류 방지)
  await connection();
  // proxy가 방금 기다렸다가 확인하지 못했으면 같은 시간을 또 기다리지 않는다
  if ((await headers()).has(LOGIN_UNCHECKED_HEADER)) return { user: null, unchecked: true };
  const stop = AbortSignal.timeout(AUTH_TIMEOUT_MS);
  const supabase = await createSupabaseServerClient(stop);
  const login = await checkLogin(supabase.auth, stop);
  if (login.state !== 'signed_in') return { user: null, unchecked: login.state === 'unchecked' };
  const metadata = login.claims.user_metadata ?? {};
  const name = [metadata.full_name, metadata.name].find(
    (value): value is string => typeof value === 'string' && value.trim() !== '',
  );
  return {
    user: { userId: login.claims.sub, name: name?.trim() ?? null },
    unchecked: false,
  };
});

type Db = Pick<ReturnType<typeof getDb>, 'select' | 'insert'>;

/**
 * userId의 고객·원장님 쪽 계정과 연결된 샵·역할을 DB에서 읽는다. 로그인 정보(profiles)가 없으면 null. 로그인 콜백과 테스트가 같이 쓴다.
 * 끝나지 않은 연결은 한 계정에 하나라(shop_members_owner_id_active_unique) 늘 한 줄이다
 */
export async function loadAccount(
  db: Pick<Db, 'select'>,
  userId: string,
  mode: AccountMode,
): Promise<CurrentAccount | null> {
  const [row] = await db
    .select({
      userId: profiles.id,
      email: profiles.email,
      isAdmin: profiles.isAdmin,
      customerId: customers.id,
      ownerId: owners.id,
      shopId: shopMembers.shopId,
      memberRole: shopMembers.role,
      isManager: shopMembers.isManager,
      designerId: designers.id,
      designerName: designers.name,
    })
    .from(profiles)
    .leftJoin(customers, and(eq(customers.userId, profiles.id), isNull(customers.withdrawnAt)))
    .leftJoin(owners, and(eq(owners.userId, profiles.id), isNull(owners.withdrawnAt)))
    .leftJoin(shopMembers, and(eq(shopMembers.ownerId, owners.id), isNull(shopMembers.endedAt)))
    .leftJoin(designers, eq(designers.id, shopMembers.designerId))
    .where(eq(profiles.id, userId));
  if (!row) return null;
  const { memberRole, isManager, designerId, designerName, ...account } = row;
  return {
    ...account,
    mode,
    shopRole: toShopRole(memberRole, isManager),
    designer:
      designerId !== null && designerName !== null ? { id: designerId, name: designerName } : null,
  };
}

/** 연결의 역할(owner·staff)과 매니저 여부를 권한에 쓰는 역할로 바꾼다. 모르는 역할은 권한이 가장 적은 디자이너로 본다 */
function toShopRole(memberRole: string | null, isManager: boolean | null): ShopActorRole | null {
  if (memberRole === null) return null;
  if (memberRole === 'owner') return 'owner';
  return isManager ? 'manager' : 'designer';
}

/**
 * 첫 로그인이면 profiles를 만든다. 이미 있으면 그대로 둔다(로그인 콜백).
 * 같은 사람 표시(#154)를 처음부터 채운다. 로그인 정보까지 지운 사람이 같은 이메일로 다시 가입하면 새 줄이 되는데,
 * 신규 고객 판별이 이 값으로 예전 이력을 잇는다. 키가 없으면 비워 둔다(같은 로그인 안의 계정만 잇는다)
 */
export async function ensureProfile(
  db: Pick<Db, 'insert'>,
  userId: string,
  email: string,
): Promise<void> {
  await db
    .insert(profiles)
    .values({ id: userId, email, identityHash: identityHashOf(email) })
    .onConflictDoNothing({ target: profiles.id });
}
