// 푸시를 보내는 중이라는 표시(push-sending.ts)를 DB에서 가르고 끝낸다. 서버에서만 부른다.
// notify, 운영자 대상 지정 알림(A-109), 운영자 다시 보내기(#373 ⑤)가 같이 쓴다.

import 'server-only';

import { eq, type SQL, sql } from 'drizzle-orm';

import type { getDb } from '@/db';
import { notifications } from '@/db/schema';
import { PUSH_SENDING_MINUTES } from '@/server/policy/notifications';

import { sendingMark } from './push-sending';

/**
 * 지금 보내는 중이 아닌 알림. 보내기 시작한 지 PUSH_SENDING_MINUTES가 지났으면 보내다 멈춘 것으로 본다.
 * 시각은 ISO 글자라서 글자 순서로 비교해도 시각 순서와 같다
 */
export function notSendingNow(now: Date): SQL {
  const stopped = sendingMark(new Date(now.getTime() - PUSH_SENDING_MINUTES * 60_000));
  return sql`(${notifications.error} is null or ${notifications.error} not like 'sending:%' or ${notifications.error} collate "C" <= ${stopped})`;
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
