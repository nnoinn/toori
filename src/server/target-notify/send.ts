// 대상 지정 알림(A-109)의 푸시 보내기. 운영자 화면이 기다리지 않게 서버 함수가 응답 뒤(after)에 부른다.
// 알림함에 넣을 때 푸시를 켜 둔 기기가 있어 '보내는 중'으로 적은 알림만 보낸다. 한 기기라도 받으면 sent로 바꾼다(notify와 같다).
// 보내다 서버가 멈추면 남은 사람의 알림은 '보내지 못함'에 남는다(#1023 서-12).
// 한 사람이 실패해도 나머지는 보낸다. 실패한 알림은 운영자가 알림 확인 화면에서 다시 보낼 수 있다(#373 ⑤).

import 'server-only';

import type { getDb } from '@/db';
import { sendToDevices } from '@/server/notifications/notify';
import { markPushSent } from '@/server/notifications/push-sending-store';
import { readPushTargets } from '@/server/notifications/subscription-store';
import { TARGET_NOTIFY_PUSH_CONCURRENCY } from '@/server/policy/target-notify';

import type { TargetAudience } from './rules';
import { type InsertedTargetNotification, markTargetNotificationFailed } from './store';

type Db = ReturnType<typeof getDb>;

export type TargetPushSummary = { sent: number; failed: number };

async function pushOne(
  db: Db,
  row: InsertedTargetNotification,
  input: { audience: TargetAudience; message: { title: string; body: string; url: string } },
): Promise<boolean> {
  try {
    const targets = await readPushTargets(db, { userId: row.userId, accountType: input.audience });
    const results =
      targets.length === 0
        ? []
        : await sendToDevices(db, targets, {
            id: row.id,
            ...input.message,
            accountType: input.audience,
          });
    if (results.includes('sent')) {
      await markPushSent(db, row.id);
      return true;
    }
    await markTargetNotificationFailed(
      db,
      row.id,
      results.length === 0 ? 'no_device' : results.join(','),
    );
    return false;
  } catch (error) {
    console.error(
      '[target-notify] 푸시 실패:',
      row.id,
      error instanceof Error ? error.name : 'unknown',
    );
    await markTargetNotificationFailed(db, row.id, 'error').catch(() => {});
    return false;
  }
}

/** 보내는 중으로 적은 알림을 기기마다 보낸다. TARGET_NOTIFY_PUSH_CONCURRENCY명씩 동시에 */
export async function pushTargetNotifications(
  db: Db,
  input: {
    audience: TargetAudience;
    rows: readonly InsertedTargetNotification[];
    message: { title: string; body: string; url: string };
  },
): Promise<TargetPushSummary> {
  const rows = input.rows.filter((row) => row.status === 'sending');
  let sent = 0;
  for (let i = 0; i < rows.length; i += TARGET_NOTIFY_PUSH_CONCURRENCY) {
    const chunk = rows.slice(i, i + TARGET_NOTIFY_PUSH_CONCURRENCY);
    const results = await Promise.all(chunk.map((row) => pushOne(db, row, input)));
    sent += results.filter(Boolean).length;
  }
  return { sent, failed: rows.length - sent };
}
