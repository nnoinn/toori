// 문의하는 계정(세션). 서버에서만 부른다. 고객·원장님이 같은 함수를 쓰고, 어느 계정인지는 로그인 때 고른 모드로 정한다(#719).
// 입력에 계정 id를 넣어도 쓰지 않는다. 원장님 쪽은 샵에 연결된 계정이면(입점 승인 전, 서브관리자 포함 S-415) 보낼 수 있다.

import 'server-only';

import { fail, ok, type Result } from '@/lib/result';
import { AUTH_ERRORS, type MemberAuth, requireAccount } from '@/server/auth';

export type InquirySender =
  { kind: 'customer'; userId: string; customerId: string } | ({ kind: 'owner' } & MemberAuth);

/**
 * 지금 세션의 문의 계정. 실패: UNAUTHENTICATED, LOGIN_UNCHECKED(로그인 서버가 답하지 않음), WRONG_MODE(운영자 모드), NO_CUSTOMER_ACCOUNT·NO_OWNER_ACCOUNT(가입 전),
 * NO_SHOP(샵이 없는 원장님 쪽 계정). 문구는 requireCustomer·requireMember와 같다
 */
export async function requireInquirySender(): Promise<Result<InquirySender>> {
  const signedIn = await requireAccount();
  if (!signedIn.ok) return signedIn;
  const account = signedIn.data;
  if (account.mode === 'customer') {
    if (!account.customerId) {
      return fail('NO_CUSTOMER_ACCOUNT', AUTH_ERRORS.NO_CUSTOMER_ACCOUNT);
    }
    return ok({ kind: 'customer', userId: account.userId, customerId: account.customerId });
  }
  if (account.mode === 'owner') {
    if (!account.ownerId) return fail('NO_OWNER_ACCOUNT', AUTH_ERRORS.NO_OWNER_ACCOUNT);
    if (!account.shopId || !account.shopRole) return fail('NO_SHOP', AUTH_ERRORS.NO_SHOP);
    return ok({
      kind: 'owner',
      userId: account.userId,
      ownerId: account.ownerId,
      shopId: account.shopId,
      role: account.shopRole,
      designerId: account.designer?.id ?? null,
    });
  }
  return fail('WRONG_MODE', AUTH_ERRORS.WRONG_MODE_CUSTOMER);
}
