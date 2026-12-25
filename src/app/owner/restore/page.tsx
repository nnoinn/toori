import { Suspense } from 'react';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

import { LoadingCards } from '@/components/ui/state';
import { getCheckedAccount } from '@/server/auth';
import { OWNER_JOIN_PATH } from '@/server/auth/paths';
import { WITHDRAWAL_RESTORE_DAYS } from '@/server/policy/withdrawal';

import { readOwnerRestorable, readWithdrawnShopOwner } from './read-restorable';
import { OwnerRestoreForm } from './restore-form';
import {
  ownerEntryRedirect,
  restoreDates,
  restoreDescription,
  restoreNotes,
  restoreReturnPath,
} from './restore-rules';

export const metadata: Metadata = { title: '계정 되살리기' };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

// 원장님 계정 되살리기 (#154 3장). 탈퇴한 지 30일 안에 같은 로그인으로 원장님 모드에 들어오면 가입 화면이 이리로 보낸다.
// 디자이너·매니저나 샵이 없던 계정이었으면 계정만 돌아온다고 안내한다(S-415, MEMBER-15).
// 초대 받기 화면에서 왔으면(?next=초대 주소) 되살린 뒤 그 초대 화면으로 돌아간다(S-415, #795).
// 로그인 확인은 <Suspense> 안에서 한다(기술 가이드 2장)
export default function OwnerRestorePage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <Suspense fallback={<LoadingCards count={1} />}>
      <OwnerRestoreContent searchParams={searchParams} />
    </Suspense>
  );
}

async function OwnerRestoreContent({ searchParams }: { searchParams: SearchParams }) {
  const { next } = await searchParams;
  // proxy가 먼저 막지만(원장님 모드로 로그인해야 들어옴) 한 번 더 확인한다.
  // 이미 원장님 계정이 있으면 원장님 화면으로, 되살릴 계정이 없으면 가입 화면으로
  const account = await getCheckedAccount();
  const restorable = await readOwnerRestorable(account);
  const to = ownerEntryRedirect('restore', account, restorable);
  if (to !== null || restorable === null || account === null) redirect(to ?? OWNER_JOIN_PATH);

  const dates = restoreDates(restorable);
  const notes = restoreNotes(await readWithdrawnShopOwner(account.userId));
  return (
    <OwnerRestoreForm
      description={restoreDescription(WITHDRAWAL_RESTORE_DAYS)}
      withdrawnAt={dates.withdrawnAt}
      until={dates.until}
      notes={notes}
      afterPath={restoreReturnPath(next)}
    />
  );
}
