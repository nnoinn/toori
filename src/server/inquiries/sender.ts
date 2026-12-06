// 문의하는 계정(세션). 서버에서만 부른다. 고객·원장님이 같은 함수를 쓰고, 어느 계정인지는 로그인 때 고른 모드로 정한다(#719).
// 입력에 계정 id를 넣어도 쓰지 않는다. 원장님은 원장님 계정이 있으면(입점 승인 전 포함) 보낼 수 있다.

import 'server-only';

import { fail, ok, type Result } from '@/lib/result';
import { AUTH_ERRORS, getCurrentAccount } from '@/server/auth';

export type InquirySender =
  | { kind: 'customer'; userId: string; customerId: string }
  | { kind: 'owner'; userId: string; ownerId: string; shopId: string };

/**
 * 지금 세션의 문의 계정. 실패: UNAUTHENTICATED, WRONG_MODE(운영자 모드), NO_CUSTOMER_ACCOUNT·NO_OWNER_ACCOUNT(가입 전).
 * 문구는 requireCustomer·requireOwner와 같다
 */
export async function requireInquirySender(): Promise<Result<InquirySender>> {
  const account = await getCurrentAccount();
  if (!account) return fail('UNAUTHENTICATED', AUTH_ERRORS.UNAUTHENTICATED);
  if (account.mode === 'customer') {
    if (!account.customerId) {
      return fail('NO_CUSTOMER_ACCOUNT', AUTH_ERRORS.NO_CUSTOMER_ACCOUNT);
    }
    return ok({ kind: 'customer', userId: account.userId, customerId: account.customerId });
  }
  if (account.mode === 'owner') {
    // 원장님 계정과 샵은 가입 때 한 트랜잭션으로 만들어지므로 둘 중 하나라도 없으면 가입 전이다
    if (!account.ownerId || !account.shopId) {
      return fail('NO_OWNER_ACCOUNT', AUTH_ERRORS.NO_OWNER_ACCOUNT);
    }
    return ok({
      kind: 'owner',
      userId: account.userId,
      ownerId: account.ownerId,
      shopId: account.shopId,
    });
  }
  return fail('WRONG_MODE', AUTH_ERRORS.WRONG_MODE_CUSTOMER);
}
