import { optionalRead } from '@/lib/optional-read';
import { getCheckedAccount } from '@/server/auth';

import { signedInAs } from './account-watch';
import { AccountWatcher } from './account-watcher';

/**
 * 이 탭이 누구로, 고객·원장님·운영자 중 어느 쪽으로 로그인했는지 AccountWatcher에 알려 준다.
 * 로그인 안 했으면 account가 null이다. 계정을 읽지 못하거나 로그인을 확인하지 못했으면(3-1 공-6) 그 탭만 보지 않고 화면은 그대로 열린다
 * (optionalRead). 확인 못 한 것을 null로 알리면 로그아웃한 줄 알고 다른 탭까지 새로 연다.
 * 로그인 쿠키를 읽으므로 화면 틀에서 <Suspense> 안에 둔다(Cache Components)
 */
export async function AccountWatchGate() {
  const signedIn = await optionalRead('account-watch', async () => {
    const account = await getCheckedAccount();
    return { account: account && signedInAs(account) };
  });
  return signedIn && <AccountWatcher account={signedIn.account} />;
}
