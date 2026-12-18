// 초대 링크 규칙 (S-415, 연결 34 #898). DB 없이 판단하는 부분만 둔다.

import type { ShopActorRole } from '@/db/schema/members';
import type { AccountMode } from '@/server/auth/account-mode';
import { INVITE_EXPIRY_DAYS } from '@/server/policy';

import { type InviteBlockCode, MEMBER_ERRORS } from './errors';

const DAY_MS = 24 * 60 * 60 * 1000;

/** 지금 만드는 링크를 쓸 수 있는 마지막 시각 */
export function inviteExpiresAt(now: Date): Date {
  return new Date(now.getTime() + INVITE_EXPIRY_DAYS * DAY_MS);
}

/** 초대 화면이 보여 줄 것(#898). 링크를 연 사람의 계정 상태로 정한다 */
export type InviteViewer =
  | { state: 'login_required' }
  | { state: 'customer_mode' }
  | { state: 'needs_account'; name: string | null }
  | { state: 'ready'; name: string }
  | { state: 'blocked'; code: InviteBlockCode; message: string };

export type InviteViewerInput = {
  /** 로그인 안 했으면 null */
  account: {
    mode: AccountMode;
    ownerId: string | null;
    shopId: string | null;
    shopRole: ShopActorRole | null;
  } | null;
  /** 링크의 샵 */
  inviteShopId: string;
  /** 원장님 쪽 계정이 없는데 탈퇴한 지 30일이 안 된 원장님 쪽 계정이 있다(#154) */
  restorable: boolean;
  /** 간편 로그인 이름(원장님 쪽 계정을 만들 때 미리 채운다) */
  sessionName: string | null;
  /** 원장님 쪽 계정의 이름(owners.name) */
  ownerName: string | null;
};

function blocked(code: InviteBlockCode): InviteViewer {
  return { state: 'blocked', code, message: MEMBER_ERRORS[code] };
}

/**
 * 링크를 연 사람에게 보여 줄 상태. 원장님 쪽으로 로그인해야 받고(고객·운영자 모드면 customer_mode),
 * 원장님 쪽 계정은 한 번에 샵 하나에만 연결된다(S-415). 받을 때(acceptShopInvite)도 같은 판단을 다시 한다
 */
export function inviteViewerState(input: InviteViewerInput): InviteViewer {
  const { account } = input;
  if (!account) return { state: 'login_required' };
  if (account.mode !== 'owner') return { state: 'customer_mode' };
  if (account.ownerId === null) {
    if (input.restorable) return blocked('WITHDRAWN_RESTORABLE');
    return { state: 'needs_account', name: input.sessionName };
  }
  if (account.shopId === null) return { state: 'ready', name: input.ownerName ?? '' };
  const isOwner = account.shopRole === 'owner';
  if (account.shopId === input.inviteShopId)
    return blocked(isOwner ? 'OWN_SHOP' : 'ALREADY_MEMBER');
  return blocked(isOwner ? 'OTHER_SHOP_OWNER' : 'OTHER_SHOP_STAFF');
}
