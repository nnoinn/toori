import { NotificationToaster } from '@/components/ui/notification-toast';
import { optionalRead } from '@/lib/optional-read';
import { getCheckedAccount } from '@/server/auth';

import { NOTIFICATIONS_PATH } from './(tabs)/notifications/notification-rules';

/**
 * 고객 화면의 새 알림 안내(NOTI-06). 화면 틀은 다른 화면으로 가도 그대로 남아서, 원장님으로 들어온 탭의 안내는 고객이 아니라는 답을 듣고
 * 멈춰 있다. 그 탭에서 고객으로 바꾸거나 가입하면 key가 바뀌어 처음부터 다시 묻는다(#1012 손-17).
 * 로그인을 읽지 못해도 안내는 둔다. 로그인 쿠키를 읽으므로 화면 틀에서 <Suspense> 안에 둔다(Cache Components)
 */
export async function NotificationToasterGate() {
  const customerId = await optionalRead('notification-toast', async () => {
    const account = await getCheckedAccount();
    return account?.mode === 'customer' ? account.customerId : null;
  });
  return <NotificationToaster key={customerId} account="customer" inboxHref={NOTIFICATIONS_PATH} />;
}
