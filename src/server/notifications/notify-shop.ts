// 샵 알림 하나를 받는 사람 모두에게 한 번씩 보낸다 (S-415, 연결 35, #794). 서버에서만 부른다.
// 정산·패널티·입점 심사·게시 멈춤·계정 알림은 원장님만 받으므로 이 함수를 쓰지 않고 notify로 원장님에게만 보낸다

import 'server-only';

import type { getDb } from '@/db';

import { type NewNotification, notify } from './notify';
import { readShopRecipients, type ShopAlertTarget } from './shop-recipients';

export type ShopNotification = Omit<NewNotification, 'userId' | 'accountType'> & {
  /** 서브관리자(디자이너·매니저)에게 다르게 보낼 문구. 정산·패널티·매출은 원장님만 보므로 그 말을 뺀 문구를 넣는다 */
  staff?: Partial<Pick<NewNotification, 'title' | 'body'>>;
};

/**
 * 그 샵의 원장님, 매니저, 매물의 디자이너 계정에게 보낸다. 같은 알림 막기는 받는 계정마다 따로라 알림 키는 하나를 같이 쓴다.
 * 한 사람에게 보내지 못해도 나머지는 끝까지 보낸 뒤 실패를 알린다(부른 쪽이 기록한다)
 */
export async function notifyShop(
  db: ReturnType<typeof getDb>,
  target: ShopAlertTarget,
  { staff, ...message }: ShopNotification,
): Promise<void> {
  const recipients = await readShopRecipients(db, target);
  const results = await Promise.allSettled(
    recipients.map(({ userId, isOwner }) =>
      notify(db, { userId, accountType: 'owner', ...message, ...(isOwner ? {} : staff) }),
    ),
  );
  const failed = results.find((result) => result.status === 'rejected');
  if (failed) throw failed.reason;
}
