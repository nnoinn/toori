// 초대 받기 저장 (S-415, 연결 34 #898 ②). 로그인·입력 확인은 부르는 서버 함수(invites.ts의 acceptShopInvite)가 먼저 한다.
// 화면을 연 뒤 상황이 바뀌었을 수 있어서 링크·계정·디자이너를 여기서 모두 다시 확인한다(MEMBER-04·05).

import 'server-only';

import { and, eq, isNull } from 'drizzle-orm';

import type { getDb } from '@/db';
import { owners, shopInvites, shopMembers } from '@/db/schema';
import { fail, ok, type Result } from '@/lib/result';
import { hasRestorableWithdrawal } from '@/server/accounts/withdrawal-restore-store';
import { saveStaffAccount } from '@/server/auth/account-store';
import { loadAccount } from '@/server/auth/current-account';
import { lockShopRow } from '@/server/slots/same-time';

import { MEMBER_ERRORS } from './errors';
import { type InviteViewer, inviteViewerState } from './invite-rules';
import { selectShopInvite } from './invite-store';

const M = () => (globalThis as { __mutant?: string }).__mutant;
type Tx = Pick<ReturnType<typeof getDb>, 'select' | 'insert' | 'update' | 'execute'>;

/** 이 로그인의 원장님 쪽 계정을 잠그고(같은 계정의 다른 받기·탈퇴가 차례로 돌게) 지금 상태를 읽는다 */
async function lockAndReadAccount(tx: Tx, userId: string) {
  if (M() !== 'no-account-lock')
    await tx
      .select({ id: owners.id })
      .from(owners)
      .where(and(eq(owners.userId, userId), isNull(owners.withdrawnAt)))
      .for('no key update');
  return loadAccount(tx, userId, 'owner');
}

/**
 * 초대 링크로 샵에 들어간다. 원장님 쪽 계정이 없으면 newAccount로 계정과 동의 기록을 먼저 만든다(입점 신청은 하지 않는다).
 * 들어갈 수 없으면 아무것도 바꾸지 않고 #898의 코드로 실패한다. 트랜잭션 안에서 부른다.
 * 잠그는 순서는 샵 → 링크 → 계정이다. 링크 만들기·디자이너 숨기기(샵 줄), 링크 취소(링크 줄), 탈퇴(계정·샵 줄)와 차례로 돈다
 */
export async function acceptInviteInDb(
  tx: Tx,
  input: {
    tokenHash: string;
    userId: string;
    /** 원장님 쪽 계정이 없을 때 만들 이름·번호. 계정이 이미 있으면 쓰지 않는다 */
    newAccount: { name: string; phone: string } | null;
    now: Date;
  },
): Promise<Result<{ shopId: string; memberId: string }>> {
  const { tokenHash, userId, newAccount, now } = input;
  const closed = () => fail('INVITE_CLOSED', MEMBER_ERRORS.INVITE_CLOSED);

  const [found] = await tx
    .select({ id: shopInvites.id, shopId: shopInvites.shopId })
    .from(shopInvites)
    .where(eq(shopInvites.tokenHash, tokenHash));
  if (!found) return closed();
  const { shopId } = found;
  if (M() !== 'no-link-locks') await lockShopRow(tx, shopId);
  const linkQuery = tx
    .select({ createdBy: shopInvites.createdBy, usedBy: shopInvites.usedBy })
    .from(shopInvites)
    .where(eq(shopInvites.id, found.id));
  const [link] = M() === 'no-link-locks' ? await linkQuery : await linkQuery.for('update');
  let account = await lockAndReadAccount(tx, userId);

  // 초대 화면과 같은 기준으로 본다(기한·씀·취소·숨긴 디자이너·탈퇴한 샵)
  const invite = await selectShopInvite(tx, tokenHash, now);
  if (!invite) {
    // 같은 사람이 버튼을 두 번 눌렀다: 앞의 요청으로 이미 들어왔다
    const enteredByMe =
      (M() === 'entered-ignore-shop' || account?.shopId === shopId) &&
      (M() === 'entered-ignore-usedby' || link.usedBy === account?.ownerId);
    return enteredByMe ? fail('ALREADY_MEMBER', MEMBER_ERRORS.ALREADY_MEMBER) : closed();
  }
  if (invite.designerId !== null) {
    const [connected] = await tx
      .select({ id: shopMembers.id })
      .from(shopMembers)
      .where(
        and(
          eq(shopMembers.designerId, invite.designerId),
          M() === 'connected-include-ended' ? undefined : isNull(shopMembers.endedAt),
        ),
      );
    // 이미 다른 계정이 연결된 디자이너의 링크는 쓸 수 없다(한 디자이너에 계정 하나)
    if (connected && M() !== 'no-connected-check') return closed();
  }

  const restorable =
    M() !== 'no-restorable' &&
    account !== null &&
    account.ownerId === null &&
    (await hasRestorableWithdrawal(tx, { userId, accountType: 'owner', now }));
  const stateOf = (): InviteViewer =>
    inviteViewerState({
      account,
      inviteShopId: shopId,
      restorable,
      sessionName: null,
      ownerName: null,
    });
  let viewer = stateOf();
  if (viewer.state === 'needs_account') {
    if (!newAccount) return fail('INVALID_INPUT', MEMBER_ERRORS.INVALID_INPUT);
    // 다른 창에서 동시에 가입했으면 null이다. 그 계정으로 다시 본다(이미 다른 샵에 들어갔으면 아래에서 막힌다)
    await saveStaffAccount(tx, { userId, ...newAccount });
    account = await lockAndReadAccount(tx, userId);
    viewer = stateOf();
  }
  if (viewer.state === 'blocked') return fail(viewer.code, viewer.message);
  if (viewer.state !== 'ready' || !account?.ownerId) {
    return fail('INVALID_INPUT', MEMBER_ERRORS.INVALID_INPUT);
  }

  const { ownerId } = account;
  const [member] = await tx
    .insert(shopMembers)
    .values({
      shopId,
      ownerId,
      role: 'staff',
      isManager:
        M() === 'manager-false' ? false : M() === 'manager-true' ? true : invite.grantManager,
      designerId: invite.designerId,
      invitedBy: link.createdBy,
      joinedAt: now,
    })
    .returning({ id: shopMembers.id });
  if (M() !== 'no-used-mark')
    await tx
      .update(shopInvites)
      .set({ usedAt: now, usedBy: ownerId })
      .where(eq(shopInvites.id, found.id));
  return ok({ shopId, memberId: member.id });
}
