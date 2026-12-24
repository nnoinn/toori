import { unstable_rethrow } from 'next/navigation';

import { getCurrentAccount } from '@/server/auth';

import { AccountWatcher } from './account-watcher';

/**
 * 이 탭이 누구로 로그인했는지 AccountWatcher에 알려 준다. 고객·원장님 중 어느 쪽으로 들어왔든 로그인한 사람을 본다.
 * 로그인 쿠키를 읽으므로 화면 틀에서 <Suspense> 안에 둔다(Cache Components)
 */
export async function AccountWatchGate() {
  const userId = await readSignedInUserId();
  return userId === undefined ? null : <AccountWatcher userId={userId} />;
}

/** 로그인 안 했으면 null. 계정을 읽지 못하면 undefined다. 그래도 화면은 열려야 해서 그 탭은 보지 않는다 */
async function readSignedInUserId(): Promise<string | null | undefined> {
  try {
    return (await getCurrentAccount())?.userId ?? null;
  } catch (caught) {
    unstable_rethrow(caught);
    return undefined;
  }
}
