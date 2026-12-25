// 화면(페이지·레이아웃)용 권한 확인 (Issue #47 2·3장). 실패하면 결과를 돌려주지 않고 알맞은 화면으로 보낸다.
// 첫 진입 안내용이다. 데이터를 읽고 저장하는 서버 함수는 따로 첫 줄에서 require…()를 부른다.
// <Suspense> 안의 서버 컴포넌트에서 부른다(current-account.ts 머리말).
// 로그인 서버가 답하지 않아 확인하지 못했으면(LOGIN_UNCHECKED) 다른 곳으로 보내지 않고 던져서 오류 화면(error.tsx)을 보여 준다(3-1 공-6)

import 'server-only';

import { notFound, redirect } from 'next/navigation';

import type { Result } from '@/lib/result';

import { LoginUncheckedError } from './current-account';
import { customerJoinPath, loginPath, OWNER_JOIN_PATH, OWNER_START_PATH } from './paths';
import {
  type MemberAuth,
  type OwnerAuth,
  requireAdmin,
  requireCustomer,
  requireManager,
  requireMember,
  requireOwner,
} from './require';

/**
 * 고객 화면. 로그인 안 했거나 원장님 모드면 로그인 화면으로, 고객 계정이 없으면 약관 화면(/join)으로 보낸다.
 * next는 지금 화면 주소. 로그인·약관 동의 뒤 여기로 돌아온다
 */
export async function ensureCustomerPage(
  next?: string,
): Promise<{ userId: string; customerId: string }> {
  const result = await requireCustomer();
  if (result.ok) return result.data;
  if (result.error.code === 'LOGIN_UNCHECKED') throw new LoginUncheckedError();
  if (result.error.code === 'NO_CUSTOMER_ACCOUNT') redirect(customerJoinPath(next));
  redirect(loginPath('customer', next));
}

/**
 * 원장님만 보는 화면(정산·계좌·사업자 정보·통계 등). 로그인 안 했거나 고객 모드면 원장님 토글로 로그인 화면에,
 * 원장님 쪽 계정이 없으면 원장님 가입(/owner/join)으로, 샵이 없으면 고르는 화면(/owner/start)으로 보낸다.
 * 매니저·디자이너가 열면 다른 곳으로 보내지 않고 "접근 권한이 없어요"(owner/(console)/not-found.tsx)를 보여 준다(S-415).
 * /owner/join·/owner/start·초대 받기 화면에서는 부르지 않는다
 */
export async function ensureOwnerPage(next?: string): Promise<OwnerAuth> {
  return ownerSidePage(await requireOwner(), next);
}

/** 원장님·매니저가 보는 화면(샵 정보·메뉴·디자이너 목록 등). 나머지는 ensureOwnerPage와 같다 */
export async function ensureManagerPage(next?: string): Promise<MemberAuth> {
  return ownerSidePage(await requireManager(), next);
}

/**
 * 샵에 연결된 모두가 보는 화면(대시보드·예약 현황·매물 등록·알림함 등). 디자이너면 화면이 읽는 매물·예약을
 * 자기 디자이너 것으로 좁힌다(ownDesignerCondition·canHandleDesigner). 나머지는 ensureOwnerPage와 같다
 */
export async function ensureMemberPage(next?: string): Promise<MemberAuth> {
  return ownerSidePage(await requireMember(), next);
}

function ownerSidePage<T>(result: Result<T>, next?: string): T {
  if (result.ok) return result.data;
  switch (result.error.code) {
    case 'LOGIN_UNCHECKED':
      throw new LoginUncheckedError();
    case 'NO_OWNER_ACCOUNT':
      redirect(OWNER_JOIN_PATH);
    case 'NO_SHOP':
      redirect(OWNER_START_PATH);
    case 'OWNER_ONLY':
    case 'MANAGER_ONLY':
      notFound();
    default:
      redirect(loginPath('owner', next));
  }
}

/** 운영자 화면. 관리자가 아니면 화면이 있다는 것도 알리지 않게 404를 보여준다 */
export async function ensureAdminPage(): Promise<{ userId: string }> {
  const result = await requireAdmin();
  if (result.ok) return result.data;
  if (result.error.code === 'LOGIN_UNCHECKED') throw new LoginUncheckedError();
  notFound();
}
