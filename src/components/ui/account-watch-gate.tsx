import { optionalRead } from '@/lib/optional-read';
import { getCurrentAccount } from '@/server/auth';

import { AccountWatcher } from './account-watcher';

/**
 * 이 탭이 누구로 로그인했는지 AccountWatcher에 알려 준다. 고객·원장님·운영자 중 어느 쪽으로 들어왔든 로그인한 사람을 본다.
 * 로그인 안 했으면 userId가 null이다. 계정을 읽지 못하면 그 탭만 보지 않고 화면은 그대로 열린다(optionalRead).
 * 로그인 쿠키를 읽으므로 화면 틀에서 <Suspense> 안에 둔다(Cache Components)
 */
export async function AccountWatchGate() {
  const signedIn = await optionalRead('account-watch', async () => ({
    userId: (await getCurrentAccount())?.userId ?? null,
  }));
  return signedIn && <AccountWatcher userId={signedIn.userId} />;
}
