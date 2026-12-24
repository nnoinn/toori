// 대상 지정 알림(A-109)을 실제로 넣고 보낸다. 운영자 [알림 보내기](/admin/notify)와
// 활동이 줄어든 샵의 [알림 보내기](A-112)가 같이 쓴다. 권한·조건 확인은 부르는 쪽이 먼저 한다.
// 알림함에 넣기 + 운영자 처리 기록(notification.target_send)을 한 트랜잭션으로 하고, 푸시는 응답 뒤에 보낸다(send.ts).

import 'server-only';

import { after } from 'next/server';

import { getDb } from '@/db';
import { recordAdminAction } from '@/server/admin/action-store';

import {
  TARGET_NOTIFY_ACTION,
  TARGET_NOTIFY_TARGET_TYPE,
  type TargetNotifyInput,
  targetNotifyMemo,
  targetNotifyMessage,
} from './rules';
import { pushTargetNotifications } from './send';
import { insertTargetNotifications } from './store';

type Db = ReturnType<typeof getDb>;

/**
 * userIds(받을 사람의 profiles.id)에게 notice를 보낸다.
 * 보낸 번호(sendId)와 알림함에 넣은 수, 그중 푸시를 켜 둔 사람 수를 돌려준다
 */
export async function deliverTargetNotification(
  db: Db,
  input: { adminId: string; notice: TargetNotifyInput; userIds: string[] },
): Promise<{ sendId: string; count: number; pushCount: number }> {
  const { adminId, notice, userIds } = input;
  const sendId = crypto.randomUUID();
  const message = targetNotifyMessage(notice);
  const onlyAccountId = notice.accountIds?.length === 1 ? notice.accountIds[0] : null;
  const rows = await db.transaction(async (tx) => {
    const inserted = await insertTargetNotifications(tx, {
      sendId,
      audience: notice.audience,
      userIds,
      message,
    });
    await recordAdminAction(tx, {
      adminId,
      action: TARGET_NOTIFY_ACTION,
      // 한 계정을 골랐으면 그 계정(고객·원장님 상세로 간다), 여러 사람이면 이 보내기
      targetType: onlyAccountId ? notice.audience : TARGET_NOTIFY_TARGET_TYPE,
      targetId: onlyAccountId ?? sendId,
      memo: targetNotifyMemo(notice, inserted.length),
    });
    return inserted;
  });

  const pushCount = rows.filter((row) => row.status === 'sent').length;
  if (pushCount > 0) {
    after(async () => {
      try {
        await pushTargetNotifications(getDb(), { audience: notice.audience, rows, message });
      } catch (error) {
        console.error(
          '[target-notify] 푸시 실패:',
          error instanceof Error ? error.name : 'unknown',
        );
      }
    });
  }
  return { sendId, count: rows.length, pushCount };
}
