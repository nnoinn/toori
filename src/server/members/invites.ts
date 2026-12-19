'use server';

// 초대 링크 서버 함수 (S-415, 연결 34 #898). 화면에서는 '@/server/members'에서 가져온다.
// - 원장님 설정 > 디자이너(정민석): createShopInvite, cancelShopInvite, listShopMembers. 원장님만 부른다
// - 초대 받기 화면 /owner/invite/[토큰](정민석): readShopInvite. 로그인하지 않아도 부를 수 있다
// 초대 받기(acceptShopInvite)는 다음 PR이다(#898 ②).

import { headers } from 'next/headers';
import { z } from 'zod';

import { getDb } from '@/db';
import { getRequestNow } from '@/lib/request-time';
import { fail, ok, type Result } from '@/lib/result';
import { isUuid } from '@/lib/uuid';
import { hasRestorableWithdrawal } from '@/server/accounts/withdrawal-restore-store';
import { getCurrentAccount, requireShopOwner } from '@/server/auth';
import { getSessionUser } from '@/server/auth/current-account';
import { ownerInvitePath } from '@/server/auth/paths';

import { MEMBER_ERRORS } from './errors';
import { type InviteViewer, inviteViewerState } from './invite-rules';
import {
  cancelShopInviteInDb,
  insertShopInvite,
  selectOwnerName,
  selectShopInvite,
  selectShopMembersView,
  type ShopMembersView,
} from './invite-store';
import { hashInviteToken, isInviteToken, newInviteToken } from './invite-token';

const inviteInput = z
  .object({ designerId: z.uuid().nullable(), grantManager: z.boolean() })
  // 디자이너 없이 초대하면 매니저다
  .refine((input) => input.designerId !== null || input.grantManager);

export type CreateShopInviteInput = { designerId: string | null; grantManager: boolean };

/**
 * 초대 링크를 만든다(원장님만). 같은 디자이너(매니저만 초대면 같은 샵)의 예전 링크는 쓸 수 없게 된다.
 * url은 지금 쓰는 사이트 주소의 /owner/invite/[토큰]이다. 토큰은 저장하지 않아서 이때만 받을 수 있다
 */
export async function createShopInvite(
  shopId: string,
  input: CreateShopInviteInput,
): Promise<Result<{ inviteId: string; url: string; expiresAt: Date }>> {
  const auth = await requireShopOwner(shopId);
  if (!auth.ok) return auth;
  const parsed = inviteInput.safeParse(input);
  if (!parsed.success) return fail('INVALID_INPUT', MEMBER_ERRORS.INVALID_INPUT);

  const { token, tokenHash } = newInviteToken();
  const now = await getRequestNow();
  const saved = await getDb().transaction((tx) =>
    insertShopInvite(tx, {
      shopId,
      ...parsed.data,
      createdBy: auth.data.ownerId,
      tokenHash,
      now,
    }),
  );
  if (!saved.ok) return saved;
  const path = ownerInvitePath(token);
  // 서버 함수는 화면이 보낸 요청이라 origin이 있다. 없으면(직접 부름) 주소 뒷부분만 준다
  const origin = (await headers()).get('origin');
  return ok({ ...saved.data, url: origin ? new URL(path, origin).toString() : path });
}

/** 열린 초대 링크를 취소한다(원장님만). 이미 쓰였거나 취소된 링크면 INVITE_CLOSED */
export async function cancelShopInvite(shopId: string, inviteId: string): Promise<Result<null>> {
  const auth = await requireShopOwner(shopId);
  if (!auth.ok) return auth;
  if (!isUuid(inviteId)) return fail('INVITE_CLOSED', MEMBER_ERRORS.INVITE_ALREADY_CLOSED);
  const now = await getRequestNow();
  return getDb().transaction((tx) => cancelShopInviteInDb(tx, { shopId, inviteId, now }));
}

/** 지금 연결된 계정과 아직 쓸 수 있는 초대 링크(원장님만) */
export async function listShopMembers(shopId: string): Promise<Result<ShopMembersView>> {
  const auth = await requireShopOwner(shopId);
  if (!auth.ok) return auth;
  return ok(await selectShopMembersView(getDb(), shopId, await getRequestNow()));
}

/** 초대 화면에 보여 줄 값(#898) */
export type ShopInviteView = {
  shopName: string;
  /** null이면 매니저만 초대 */
  designerName: string | null;
  grantManager: boolean;
  expiresAt: Date;
  viewer: InviteViewer;
};

/**
 * 초대 화면(/owner/invite/[토큰])이 무엇을 보여 줄지. 로그인하지 않아도 부를 수 있다.
 * 기한이 지났거나, 썼거나, 취소됐거나, 없는 링크면 이유를 나누지 않고 INVITE_CLOSED
 */
export async function readShopInvite(token: string): Promise<Result<ShopInviteView>> {
  if (!isInviteToken(token)) return fail('INVITE_CLOSED', MEMBER_ERRORS.INVITE_CLOSED);
  const db = getDb();
  const now = await getRequestNow();
  const invite = await selectShopInvite(db, hashInviteToken(token), now);
  if (!invite) return fail('INVITE_CLOSED', MEMBER_ERRORS.INVITE_CLOSED);

  const account = await getCurrentAccount();
  const ownerMode = account?.mode === 'owner';
  const needsAccount = ownerMode && account.ownerId === null;
  const viewer = inviteViewerState({
    account,
    inviteShopId: invite.shopId,
    restorable:
      needsAccount &&
      (await hasRestorableWithdrawal(db, { userId: account.userId, accountType: 'owner', now })),
    sessionName: needsAccount ? ((await getSessionUser())?.name ?? null) : null,
    ownerName:
      ownerMode && account.ownerId !== null && account.shopId === null
        ? await selectOwnerName(db, account.ownerId)
        : null,
  });
  return ok({
    shopName: invite.shopName,
    designerName: invite.designerName,
    grantManager: invite.grantManager,
    expiresAt: invite.expiresAt,
    viewer,
  });
}
