'use server';

// 초대 링크 서버 함수 (S-415, 연결 34 #898). 화면에서는 '@/server/members'에서 가져온다.
// - 원장님 설정 > 디자이너(정민석): createShopInvite, cancelShopInvite, listShopMembers. 원장님만 부른다
// 만들기·취소는 샵 작업 기록을 같은 트랜잭션에서 남긴다(MEMBER-18, 연결 35). 들어온 것은 연결된 계정 목록의 들어온 날로 남아서 따로 적지 않는다
// - 초대 받기 화면 /owner/invite/[토큰](정민석): readShopInvite(로그인하지 않아도 부를 수 있다), acceptShopInvite(원장님 쪽 로그인)

import { headers } from 'next/headers';
import { z } from 'zod';

import { getDb } from '@/db';
import { normalizePhone } from '@/lib/phone';
import { getRequestNow } from '@/lib/request-time';
import { fail, ok, type Result } from '@/lib/result';
import { isUuid } from '@/lib/uuid';
import { hasRestorableWithdrawal } from '@/server/accounts/withdrawal-restore-store';
import { getCheckedAccount, requireAccount, requireShopOwner } from '@/server/auth';
import { getSessionUser } from '@/server/auth/current-account';
import { ownerInvitePath } from '@/server/auth/paths';
import { notifyMemberJoined } from '@/server/notifications/alerts';
import { recordShopActions } from '@/server/shop-actions';

import { acceptInviteInDb } from './accept-store';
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
  const saved = await getDb().transaction(async (tx) => {
    const result = await insertShopInvite(tx, {
      shopId,
      ...parsed.data,
      createdBy: auth.data.ownerId,
      tokenHash,
      now,
    });
    if (result.ok) {
      await recordShopActions(tx, { ...auth.data, role: 'owner' }, [
        { action: 'member.invite', targetId: result.data.inviteId, detail: parsed.data },
      ]);
    }
    return result;
  });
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
  return getDb().transaction(async (tx) => {
    const result = await cancelShopInviteInDb(tx, { shopId, inviteId, now });
    if (result.ok) {
      await recordShopActions(tx, { ...auth.data, role: 'owner' }, [
        { action: 'member.invite_cancel', targetId: inviteId },
      ]);
    }
    return result;
  });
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

  // 확인하지 못했으면(3-1 공-6) 로그인하라고 안내하지 않고 오류 화면을 보여 준다
  const account = await getCheckedAccount();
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

const newAccountInput = z.object({
  name: z.string().trim().min(1),
  // 휴대폰 번호만 받고(S-415) 하이픈 넣은 모양으로 맞춰 저장한다
  phone: z
    .string()
    .transform((value) => normalizePhone(value, 'mobile'))
    .pipe(z.string()),
  agreements: z.object({ staff: z.boolean(), privacy: z.boolean() }),
});

export type AcceptShopInviteAccount = {
  name: string;
  phone: string;
  /** 동의 문구 9장의 필수 2개: 서브관리자 이용 조건(9-1), 개인정보 수집·이용(9-2) */
  agreements: { staff: true; privacy: true };
};

/**
 * 초대 링크로 샵에 들어간다. 초대 화면이 needs_account면 account(이름·번호·동의)를 같이 넘기고, ready면 넘기지 않는다.
 * 원장님 쪽 계정을 만들 때도 입점 신청은 하지 않는다(샵·정산 계좌·입점 심사가 없다). 들어오면 원장님에게 알림이 간다.
 * 받을 때 모두 다시 확인해서, 화면을 연 뒤 상황이 바뀌었으면 #898의 코드로 실패하고 아무것도 바뀌지 않는다.
 * 이미 원장님 쪽 모드로 로그인한 사람만 부를 수 있어서 로그인 모드는 바꾸지 않는다. 성공하면 화면이 /owner로 간다
 */
export async function acceptShopInvite(
  token: string,
  account?: AcceptShopInviteAccount,
): Promise<Result<{ shopId: string }>> {
  const signedIn = await requireAccount();
  if (!signedIn.ok) return signedIn;
  const current = signedIn.data;
  if (current.mode !== 'owner') return fail('WRONG_MODE', MEMBER_ERRORS.WRONG_MODE);
  if (!isInviteToken(token)) return fail('INVITE_CLOSED', MEMBER_ERRORS.INVITE_CLOSED);

  let newAccount: { name: string; phone: string } | null = null;
  if (current.ownerId === null && account !== undefined) {
    const parsed = newAccountInput.safeParse(account);
    if (!parsed.success) return fail('INVALID_INPUT', MEMBER_ERRORS.INVALID_INPUT);
    const { agreements, ...person } = parsed.data;
    if (!agreements.staff || !agreements.privacy) {
      return fail('REQUIRED_TERMS_MISSING', MEMBER_ERRORS.REQUIRED_TERMS_MISSING);
    }
    newAccount = person;
  }

  const db = getDb();
  const now = await getRequestNow();
  const accepted = await db.transaction((tx) =>
    acceptInviteInDb(tx, {
      tokenHash: hashInviteToken(token),
      userId: current.userId,
      newAccount,
      now,
    }),
  );
  if (!accepted.ok) return accepted;
  notifyMemberJoined(db, accepted.data.memberId);
  return ok({ shopId: accepted.data.shopId });
}
