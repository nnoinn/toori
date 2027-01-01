// 원장님 가입·되살리기 화면이 되살릴 계정을 읽는다(#154 3장). 서버 화면에서만 부른다

import 'server-only';

import { getDb } from '@/db';
import { getRestorableAccount } from '@/server/accounts/withdrawal';
import { readOpenWithdrawal } from '@/server/accounts/withdrawal-restore-store';
import type { RestorableAccount } from '@/server/accounts/withdrawal-types';

import { hadStaffAtWithdrawal } from '../(console)/account/account-store';
import type { EntryAccount, WithdrawnAccountKind } from './restore-rules';

/** 원장님 모드로 로그인했고 원장님 계정이 없을 때만 읽는다. 30일 안에 탈퇴한 원장님 계정이 없거나 못 읽으면 null */
export async function readOwnerRestorable(
  account: EntryAccount,
): Promise<RestorableAccount | null> {
  if (!account || account.mode !== 'owner' || account.ownerId) return null;
  const result = await getRestorableAccount('owner');
  return result.ok ? result.data : null;
}

/**
 * 되살릴 계정이 탈퇴할 때 샵 주인이었는지, 그때 끝난 디자이너·매니저 연결이 있는지(되살리기 화면의 안내, S-415).
 * 부르는 쪽이 세션의 userId를 넘긴다. 돌려놓을 샵 상태는 샵 주인이 탈퇴할 때만 남고, 디자이너·매니저와 샵이 없던 계정은
 * 비어 있다(0045)
 */
export async function readWithdrawnAccount(userId: string): Promise<WithdrawnAccountKind> {
  const db = getDb();
  const open = await readOpenWithdrawal(db, { userId, accountType: 'owner' });
  if (open === null || open.shopStatusBefore === null || open.ownerId === null) {
    return { ownedShop: false, hadStaff: false };
  }
  const { ownerId, withdrawnAt } = open;
  return { ownedShop: true, hadStaff: await hadStaffAtWithdrawal(db, { ownerId, withdrawnAt }) };
}
