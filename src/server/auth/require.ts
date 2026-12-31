// 권한 확인 (X-102, 연결 #2, Issue #47 2장). 데이터를 읽거나 저장하는 서버 함수는 모두 첫 줄에서 부른다.
// 레이아웃의 ensure…Page()는 첫 진입 안내용이라 믿지 않는다(화면을 옮길 때 레이아웃은 다시 실행되지 않는다).
//
// 예: const auth = await requireShopOwner(shopId);
//     if (!auth.ok) return auth;
//
// 원장님 쪽 함수는 할 수 있는 사람에 맞춰 셋 중 하나를 고른다(S-415 권한 표, 연결 32). 모두 세션의 샵만 통과한다.
// - 원장님만: requireOwner·requireShopOwner. 서브관리자는 막힌다. 어느 것인지 정하지 않았으면 이것을 쓴다
// - 원장님·매니저: requireManager·requireShopManager
// - 연결된 모두(디자이너 포함): requireMember·requireShopMember. 디자이너는 자기 디자이너 것만 다루므로, 매물·예약을 다루면
//   canHandleDesigner(한 건)나 ownDesignerCondition(목록)을 꼭 같이 쓴다(designer-scope.ts)
// 샵 데이터가 아니라 그 사람의 계정 자체를 다루는 함수(탈퇴)만 샵이 없어도 통과하는 requireOwnerAccount를 쓴다

import 'server-only';

import { cookies } from 'next/headers';

import type { ShopActorRole } from '@/db/schema/members';
import { fail, ok, type Result } from '@/lib/result';

import { ACCOUNT_MODE_COOKIE, type AccountMode, parseAccountMode } from './account-mode';
import {
  checkCurrentAccount,
  checkSessionUser,
  type CurrentAccount,
  type SessionUser,
} from './current-account';

/** 실패 코드와 화면 문구(#47 2장). 화면은 error.message를 그대로 보여주고, 코드로 버튼 등을 나눈다 */
export const AUTH_ERRORS = {
  /** 손님 화면. 로그인한 적이 없는 사람도 본다 */
  UNAUTHENTICATED: '로그인이 필요해요',
  /** 원장님·운영자 화면에서 로그인이 풀렸을 때. 로그인해야 열리는 화면이라 "다시"다. 코드는 UNAUTHENTICATED로 같다(#1238) */
  LOGIN_AGAIN: '다시 로그인해 주세요',
  /** 로그인 서버가 답하지 않아 누구인지 확인하지 못했다(3-1 공-6). 로그인 화면으로 보내지 않는다. 거기서도 로그인할 수 없다 */
  LOGIN_UNCHECKED: '지금 연결이 원활하지 않아요. 잠시 후 다시 시도해 주세요',
  WRONG_MODE_CUSTOMER: '고객 계정으로 바꿔서 이용해 주세요',
  WRONG_MODE_OWNER: '원장님 계정으로 로그인해 주세요',
  NO_CUSTOMER_ACCOUNT: '약관 동의 후 이용할 수 있어요',
  NO_OWNER_ACCOUNT: '원장님 가입을 먼저 해 주세요',
  /** 원장님 쪽 계정은 있는데 연결된 샵이 없다(나왔거나 내보내진 계정, S-415) */
  NO_SHOP: '연결된 샵이 없어요',
  OWNER_ONLY: '원장님만 할 수 있어요',
  MANAGER_ONLY: '원장님이나 매니저만 할 수 있어요',
  /** 남의 샵이거나, 디자이너가 자기 디자이너 것이 아닌 매물·예약을 다룬다 */
  FORBIDDEN: '접근 권한이 없어요',
} as const;

/**
 * 로그인한 사람이면 통과한다. 계정 종류와 역할은 부르는 함수가 이어서 본다(아래 require…()에 맞는 것이 없을 때만 쓴다).
 * 로그인 안 했으면 UNAUTHENTICATED, 로그인 서버가 답하지 않았으면 LOGIN_UNCHECKED
 */
export async function requireAccount(): Promise<Result<CurrentAccount>> {
  return accountOn();
}

/** 가입 전이라 계정(profiles)이 없을 수 있는 함수(가입·계정 전환)가 로그인 세션만 볼 때. 실패는 requireAccount와 같다 */
export async function requireSessionUser(): Promise<Result<SessionUser>> {
  const { user, unchecked } = await checkSessionUser();
  return user ? ok(user) : notSignedIn(unchecked);
}

/** 로그인한 사람. screen은 실패 문구를 볼 화면이다(notSignedIn) */
async function accountOn(screen?: AccountMode): Promise<Result<CurrentAccount>> {
  const { account, unchecked } = await checkCurrentAccount();
  return account ? ok(account) : notSignedIn(unchecked, screen);
}

/**
 * 로그인하지 않았을 때의 실패. 문구는 누구의 화면인지에 맞춘다(#1238): 손님 "로그인이 필요해요", 원장님·운영자 "다시 로그인해 주세요".
 * 손님과 원장님이 같이 쓰는 함수(문의 사진·푸시 알림 등)는 screen이 없다. 로그인이 풀려도 남는 계정 모드 쿠키로 고른다
 */
async function notSignedIn(unchecked: boolean, screen?: AccountMode): Promise<Result<never>> {
  if (unchecked) return fail('LOGIN_UNCHECKED', AUTH_ERRORS.LOGIN_UNCHECKED);
  const mode = screen ?? parseAccountMode((await cookies()).get(ACCOUNT_MODE_COOKIE)?.value);
  return fail(
    'UNAUTHENTICATED',
    mode === 'customer' ? AUTH_ERRORS.UNAUTHENTICATED : AUTH_ERRORS.LOGIN_AGAIN,
  );
}

/** 고객 함수. 예약·결제는 이것만 통과한다 */
export async function requireCustomer(): Promise<Result<{ userId: string; customerId: string }>> {
  const signedIn = await accountOn('customer');
  if (!signedIn.ok) return signedIn;
  const account = signedIn.data;
  if (account.mode !== 'customer') return fail('WRONG_MODE', AUTH_ERRORS.WRONG_MODE_CUSTOMER);
  if (!account.customerId) return fail('NO_CUSTOMER_ACCOUNT', AUTH_ERRORS.NO_CUSTOMER_ACCOUNT);
  return ok({ userId: account.userId, customerId: account.customerId });
}

export type OwnerAuth = { userId: string; ownerId: string; shopId: string };

/** 샵에 연결된 계정(원장님·매니저·디자이너). ownerId는 그 사람의 원장님 쪽 계정 id다(샵 주인이 아닐 수 있다) */
export type MemberAuth = OwnerAuth & {
  role: ShopActorRole;
  /** 연결된 디자이너 id. 원장님과 매니저만인 계정은 null */
  designerId: string | null;
};

/** 원장님 쪽 계정(원장님·매니저·디자이너). 나왔거나 내보내진 계정은 샵이 없어서 shopId와 role이 null이다(S-415) */
export type OwnerAccountAuth = { userId: string; ownerId: string } & (
  { shopId: string; role: ShopActorRole } | { shopId: null; role: null }
);

/**
 * 원장님 쪽 계정이면 샵이 없어도 통과한다. 자기 계정 자체를 다루는 함수(탈퇴)만 쓴다.
 * 샵의 데이터를 읽거나 바꾸는 함수는 역할을 보는 다른 확인 함수를 쓴다
 */
export async function requireOwnerAccount(): Promise<Result<OwnerAccountAuth>> {
  return checkOwnerAccount(await accountOn('owner'));
}

/** 원장님만 하는 함수(정산·계좌·사업자 정보·통계·초대·샵 탈퇴 등). 매니저·디자이너면 OWNER_ONLY */
export async function requireOwner(): Promise<Result<OwnerAuth>> {
  return ownerOnly(checkMember(await accountOn('owner')));
}

/** 원장님만 하는 함수 중 특정 샵의 데이터를 다룰 때. 그 샵의 주인인지까지 확인한다 */
export async function requireShopOwner(shopId: string): Promise<Result<OwnerAuth>> {
  return ownerOnly(inShop(checkMember(await accountOn('owner')), shopId));
}

/** 원장님·매니저가 하는 함수(샵 정보·메뉴·디자이너 목록·원장님 사정 취소·합의 후 취소 등). 디자이너면 MANAGER_ONLY */
export async function requireManager(): Promise<Result<MemberAuth>> {
  return managerOnly(checkMember(await accountOn('owner')));
}

/** 원장님·매니저가 하는 함수 중 특정 샵의 데이터를 다룰 때 */
export async function requireShopManager(shopId: string): Promise<Result<MemberAuth>> {
  return managerOnly(inShop(checkMember(await accountOn('owner')), shopId));
}

/**
 * 샵에 연결된 모두가 부르는 함수. 통과해도 디자이너는 자기 디자이너 것만 다룬다:
 * 매물·예약을 읽거나 바꾸면 canHandleDesigner·ownDesignerCondition으로 한 번 더 확인한다
 */
export async function requireMember(): Promise<Result<MemberAuth>> {
  return checkMember(await accountOn('owner'));
}

/** 샵에 연결된 모두가 부르는 함수 중 특정 샵의 데이터를 다룰 때. 디자이너는 requireMember처럼 한 번 더 확인한다 */
export async function requireShopMember(shopId: string): Promise<Result<MemberAuth>> {
  return inShop(checkMember(await accountOn('owner')), shopId);
}

/** 운영자 함수. 계정 종류(모드)와 상관없이 profiles.is_admin으로 판단한다 */
export async function requireAdmin(): Promise<Result<{ userId: string }>> {
  const signedIn = await accountOn('admin');
  if (!signedIn.ok) return signedIn;
  const account = signedIn.data;
  // 운영자 입구(/admin/login)로 들어온 운영자 모드에서만 통과한다. 고객·원장님으로 들어와 있으면 운영자여도 막는다(#372 2장, AUTH-03)
  if (account.mode !== 'admin' || !account.isAdmin) {
    return fail('FORBIDDEN', AUTH_ERRORS.FORBIDDEN);
  }
  return ok({ userId: account.userId });
}

/** 원장님 모드로 들어온 원장님 쪽 계정인지. 원장님 쪽 확인이 모두 이것부터 본다 */
function checkOwnerAccount(signedIn: Result<CurrentAccount>): Result<OwnerAccountAuth> {
  if (!signedIn.ok) return signedIn;
  const account = signedIn.data;
  if (account.mode !== 'owner') return fail('WRONG_MODE', AUTH_ERRORS.WRONG_MODE_OWNER);
  if (!account.ownerId) return fail('NO_OWNER_ACCOUNT', AUTH_ERRORS.NO_OWNER_ACCOUNT);
  const { userId, ownerId, shopId, shopRole } = account;
  return shopId && shopRole
    ? ok({ userId, ownerId, shopId, role: shopRole })
    : ok({ userId, ownerId, shopId: null, role: null });
}

/** 원장님 쪽 계정이고 샵에 연결돼 있는지 */
function checkMember(signedIn: Result<CurrentAccount>): Result<MemberAuth> {
  const checked = checkOwnerAccount(signedIn);
  if (!signedIn.ok) return signedIn;
  if (!checked.ok) return checked;
  const { userId, ownerId, shopId, role } = checked.data;
  if (shopId === null) return fail('NO_SHOP', AUTH_ERRORS.NO_SHOP);
  return ok({ userId, ownerId, shopId, role, designerId: signedIn.data.designer?.id ?? null });
}

function inShop(member: Result<MemberAuth>, shopId: string): Result<MemberAuth> {
  if (member.ok && member.data.shopId !== shopId) return fail('FORBIDDEN', AUTH_ERRORS.FORBIDDEN);
  return member;
}

function ownerOnly(member: Result<MemberAuth>): Result<OwnerAuth> {
  if (!member.ok) return member;
  const { userId, ownerId, shopId, role } = member.data;
  return role === 'owner'
    ? ok({ userId, ownerId, shopId })
    : fail('OWNER_ONLY', AUTH_ERRORS.OWNER_ONLY);
}

function managerOnly(member: Result<MemberAuth>): Result<MemberAuth> {
  if (member.ok && member.data.role === 'designer') {
    return fail('MANAGER_ONLY', AUTH_ERRORS.MANAGER_ONLY);
  }
  return member;
}
