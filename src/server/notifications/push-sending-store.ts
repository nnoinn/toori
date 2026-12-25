// 푸시를 기다리는 중·보내는 중이라는 표시(push-sending.ts)를 DB에서 가르고 끝낸다. 서버에서만 부른다.
// notify, 차례로 보내는 푸시(push-queue.ts), 운영자 다시 보내기(#373 ⑤)가 같이 쓴다.

import 'server-only';

import { eq, type SQL, sql } from 'drizzle-orm';

import type { getDb } from '@/db';
import { notifications } from '@/db/schema';
import { PUSH_QUEUE_LATE_MINUTES, PUSH_SENDING_MINUTES } from '@/server/policy/notifications';

import { QUEUED_PREFIX, queuedMark, SENDING_PREFIX, sendingMark } from './push-sending';

function minutesBefore(now: Date, minutes: number): Date {
  return new Date(now.getTime() - minutes * 60_000);
}

/**
 * 지금 보내는 중도, 차례를 기다리는 중도 아닌 알림. 보내기 시작한 지 PUSH_SENDING_MINUTES가 지났으면 보내다 멈춘 것으로,
 * 기다린 지 PUSH_QUEUE_LATE_MINUTES가 지났으면 밀린 것으로 보고 넣는다.
 * 시각은 ISO 글자라서 글자 순서로 비교해도 시각 순서와 같다
 */
export function notSendingNow(now: Date): SQL {
  const { error } = notifications;
  const stopped = sendingMark(minutesBefore(now, PUSH_SENDING_MINUTES));
  const late = queuedMark(minutesBefore(now, PUSH_QUEUE_LATE_MINUTES));
  return sql`(case
    when ${error} like ${`${SENDING_PREFIX}%`} then ${error} collate "C" <= ${stopped}
    when ${error} like ${`${QUEUED_PREFIX}%`} then ${error} collate "C" <= ${late}
    else true end)`;
}

/** 한 기기라도 받았다. 이때만 '보냄'으로 바꾼다 */
export async function markPushSent(
  db: Pick<ReturnType<typeof getDb>, 'update'>,
  notificationId: string,
): Promise<void> {
  await db
    .update(notifications)
    .set({ status: 'sent', error: null })
    .where(eq(notifications.id, notificationId));
}
