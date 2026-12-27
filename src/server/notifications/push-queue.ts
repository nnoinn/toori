// 차례를 기다리는 푸시를 꺼내 보낸다 (NOTI-23, #1023 서-18, 기술 가이드 7장 '알림은 받을 사람 모두에게'). 서버에서만 부른다.
// 여러 사람에게 보내는 알림은 queueNotifications로 모두 알림함에 넣은 뒤, 넣은 곳이 응답 뒤에 이 함수를 불러 바로 보내기 시작한다.
// 시간이 다 되면 멈추고, 남은 것은 5분마다 도는 리마인드 작업(/api/cron/reminders)이 이어서 보낸다.
// 보내는 중에 서버가 멈추면 꺼낸 알림은 받았는지 알 수 없어서 저절로 다시 보내지 않는다. 운영자 화면의 '보내지 못함'에 남는다.

import 'server-only';

import type { getDb } from '@/db';
import { PUSH_QUEUE_BATCH } from '@/server/policy/notifications';

import { isQuietHour } from './digest';
import { readNotificationExpiry, readNotificationPayload } from './inbox-store';
import { sendToDevices } from './notify';
import {
  claimQueuedPushes,
  closeQuietPushes,
  countQueuedPushes,
  markPushOutcomes,
  type PushOutcome,
  type QueuedPush,
} from './push-queue-store';
import { type PushTarget, pushTargetKey, readPushTargetsOf } from './subscription-store';

type Db = ReturnType<typeof getDb>;

export type PushQueueSummary = {
  /** 한 기기라도 받은 사람 수 */
  sent: number;
  /** 한 기기도 받지 못한 사람 수 */
  failed: number;
  /** 광고성인데 밤 9시가 지나 푸시를 보내지 않은 사람 수(알림함에는 있다) */
  quiet: number;
  /** 시간이 다 돼서 다음 차례로 넘긴 사람 수 */
  left: number;
};

async function sendOne(
  db: Db,
  row: QueuedPush,
  targets: readonly PushTarget[],
): Promise<PushOutcome> {
  // 기다리는 사이에 푸시를 껐다
  if (targets.length === 0) return { id: row.id, result: 'no_device' };
  try {
    const results = await sendToDevices(db, targets, {
      id: row.id,
      ...readNotificationPayload(row.payload),
      accountType: row.accountType,
      expiresAt: readNotificationExpiry(row.payload) ?? undefined,
    });
    return { id: row.id, result: results.includes('sent') ? 'sent' : results.join(',') };
  } catch (error) {
    console.error('[notify] 푸시 실패:', row.id, error instanceof Error ? error.name : 'unknown');
    return { id: row.id, result: 'error' };
  }
}

/**
 * 차례를 기다리는 푸시를 먼저 저장한 것부터 PUSH_QUEUE_BATCH명씩 동시에 보낸다. 모두 보내거나 hasTime이 false가 되면 끝낸다.
 * 한 사람이 실패해도 나머지는 보낸다. 두 곳에서 동시에 불러도 한 사람에게 한 번만 간다
 */
export async function drainPushQueue(
  db: Db,
  now: Date,
  { hasTime }: { hasTime: () => boolean },
): Promise<PushQueueSummary> {
  const started = performance.now();
  const summary: PushQueueSummary = { sent: 0, failed: 0, quiet: 0, left: 0 };
  let quietClosed = false;
  while (true) {
    // 보내는 사이에 밤 9시가 될 수 있어서 꺼낼 때마다 지금 시각으로 본다
    const at = new Date(now.getTime() + (performance.now() - started));
    const quiet = isQuietHour(at);
    if (quiet && !quietClosed) {
      summary.quiet = await closeQuietPushes(db, at);
      quietClosed = true;
    }
    if (!hasTime()) {
      summary.left = await countQueuedPushes(db, at);
      return summary;
    }
    const rows = await claimQueuedPushes(db, { now: at, limit: PUSH_QUEUE_BATCH, ads: !quiet });
    if (rows.length === 0) return summary;
    const targets = await readPushTargetsOf(db, rows);
    const outcomes = await Promise.all(
      rows.map((row) => sendOne(db, row, targets.get(pushTargetKey(row)) ?? [])),
    );
    await markPushOutcomes(db, outcomes);
    const sent = outcomes.filter((outcome) => outcome.result === 'sent').length;
    summary.sent += sent;
    summary.failed += outcomes.length - sent;
  }
}
