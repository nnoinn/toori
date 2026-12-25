// 대상 지정 알림(A-109)을 실제로 넣고 보낸다. 운영자 [알림 보내기](/admin/notify)와
// 활동이 줄어든 샵의 [알림 보내기](A-112)가 같이 쓴다. 권한·조건 확인은 부르는 쪽이 먼저 한다.
// 알림함에 넣기 + 운영자 처리 기록(notification.target_send)을 한 트랜잭션으로 한다.
// 받는 사람 수에 제한이 없다(NOTI-23). 푸시는 응답 뒤에 차례로 보내고(push-queue.ts), 시간이 다 되면 남은 것은
// 5분마다 도는 리마인드 작업이 이어서 보낸다.

import 'server-only';

import { after } from 'next/server';

import { getDb } from '@/db';
import { recordAdminAction } from '@/server/admin/action-store';
import { drainPushQueue } from '@/server/notifications/push-queue';
import { queueNotifications } from '@/server/notifications/push-queue-store';
import { PUSH_QUEUE_AFTER_SECONDS } from '@/server/policy/notifications';

import {
  TARGET_NOTIFY_ACTION,
  TARGET_NOTIFY_EVENT,
  TARGET_NOTIFY_TARGET_TYPE,
  targetNotifyDedupeKey,
  type TargetNotifyInput,
  targetNotifyMemo,
  targetNotifyMessage,
} from './rules';

type Db = ReturnType<typeof getDb>;

/** 같은 보내기 번호로 이미 보냈을 때 트랜잭션을 되돌리는 표시 */
class AlreadySent extends Error {}

/**
 * userIds(받을 사람의 profiles.id)에게 notice를 보낸다.
 * 보낸 번호(sendId)와 알림함에 넣은 수, 그중 푸시를 켜 둔 사람 수를 돌려준다.
 * sendId는 화면이 정한 보내기 번호다. 같은 번호로 이미 보냈으면(두 번 누름, 연결이 끊긴 뒤 다시 누름) 아무것도 남기지 않고 null
 */
export async function deliverTargetNotification(
  db: Db,
  input: { adminId: string; notice: TargetNotifyInput; userIds: string[]; sendId: string },
): Promise<{ sendId: string; count: number; pushCount: number } | null> {
  const { adminId, notice, userIds, sendId } = input;
  const message = targetNotifyMessage(notice);
  const onlyAccountId = notice.accountIds?.length === 1 ? notice.accountIds[0] : null;
  const sending = db.transaction(async (tx) => {
    const { saved, queued } = await queueNotifications(tx, {
      accountType: notice.audience,
      event: TARGET_NOTIFY_EVENT,
      ad: notice.kind === 'ad',
      items: userIds.map((userId) => ({
        userId,
        dedupeKey: targetNotifyDedupeKey(sendId, notice.audience, userId),
        ...message,
      })),
    });
    // 한 명이라도 이 번호의 알림을 이미 받았으면 전에 보낸 것이다(먼저 누른 쪽이 저장하는 중이면 끝날 때까지 기다렸다가 안다)
    if (saved < userIds.length) throw new AlreadySent();
    await recordAdminAction(tx, {
      adminId,
      action: TARGET_NOTIFY_ACTION,
      // 한 계정을 골랐으면 그 계정(고객·원장님 상세로 간다), 여러 사람이면 이 보내기
      targetType: onlyAccountId ? notice.audience : TARGET_NOTIFY_TARGET_TYPE,
      targetId: onlyAccountId ?? sendId,
      memo: targetNotifyMemo(notice, saved),
    });
    return { count: saved, pushCount: queued };
  });
  const sent = await sending.catch((error: unknown) => {
    if (error instanceof AlreadySent) return null;
    throw error;
  });
  if (sent === null) return null;

  if (sent.pushCount > 0) {
    after(async () => {
      const started = performance.now();
      const hasTime = () => performance.now() - started < PUSH_QUEUE_AFTER_SECONDS * 1000;
      try {
        await drainPushQueue(getDb(), new Date(), { hasTime });
      } catch (error) {
        console.error(
          '[target-notify] 푸시 실패:',
          error instanceof Error ? error.name : 'unknown',
        );
      }
    });
  }
  return { sendId, ...sent };
}
