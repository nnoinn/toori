// 예약 리마인드 보내기 (C-602, W17 ①, #131). 예약 작업(/api/cron/reminders)이 5분마다 부른다.
// 거래 알림이라 밤 시간 제한이 없고 종류별로 끄지 않는다(#283). 고객에게만 보낸다.
// 받는 예약 수에 제한이 없다(NOTI-32, #1023 서-18). 모두 알림함에 넣은 뒤 푸시는 때가 가까운 것부터 차례로 보낸다.

import 'server-only';

import type { getDb } from '@/db';
import { formatKst, formatKstTime } from '@/lib/time';
import { REMINDER_MINUTES_BEFORE } from '@/server/policy';
import { NOTIFICATION_SAVE_CHUNK } from '@/server/policy/notifications';

import { drainPushQueue } from './push-queue';
import { type QueueItem, queueNotifications } from './push-queue-store';
import { type DueReminder, readDueReminders, reminderDedupeKey } from './reminder-store';

type Db = ReturnType<typeof getDb>;

const EVENT = 'reservation.reminder';
const MINUTE_MS = 60_000;

export type ReminderSummary = {
  /** 이번에 보낼 차례인 리마인드 수 */
  due: number;
  /** 알림함에 넣지 못한 수. 5분 뒤 다시 넣는다 */
  failed: number;
  /** 시간이 다 돼서 알림함에 넣지 않고 다음 차례로 넘긴 수 */
  left: number;
  /** 한 기기라도 푸시를 받은 수. 앞 차례가 남긴 푸시도 센다 */
  pushSent: number;
  /** 푸시를 켜 뒀는데 한 기기도 받지 못한 수(때가 지나 보내지 않은 것도) */
  pushFailed: number;
  /** 시간이 다 돼서 다음 차례로 넘긴 푸시 수 */
  pushLeft: number;
};

/** 리마인드 문구. 2시간 전은 날짜까지, 15분 전처럼 1시간 안쪽은 시각만 쓴다 */
export function reminderMessage(
  minutes: number,
  reminder: Pick<DueReminder, 'shopName' | 'startAt'>,
) {
  const left = minutes % 60 === 0 ? `${minutes / 60}시간` : `${minutes}분`;
  return {
    title: `예약 ${left} 전이에요`,
    body:
      minutes >= 60
        ? `${reminder.shopName} · ${formatKst(reminder.startAt)}`
        : `${reminder.shopName} · ${formatKstTime(reminder.startAt)} 시작`,
  };
}

/** 지금 보낼 차례인 리마인드를 모두 읽어 알림으로 만든다. 때가 가까운 것(15분 전)부터 */
async function readDueItems(db: Db, now: Date, missedUntil: Date | null): Promise<QueueItem[]> {
  const offsets = [...REMINDER_MINUTES_BEFORE].sort((a, b) => a - b);
  const items: QueueItem[] = [];
  for (const [index, minutes] of offsets.entries()) {
    const nextMinutes = offsets[index - 1] ?? 0;
    const due = await readDueReminders(db, { minutes, nextMinutes, now, missedUntil });
    for (const reminder of due) {
      items.push({
        userId: reminder.customerUserId,
        dedupeKey: reminderDedupeKey(minutes, reminder.reservationId),
        ...reminderMessage(minutes, reminder),
        url: `/reservations/${reminder.reservationId}`,
        // 폰이 꺼져 있다가 늦게 켜져도 다음 리마인드 때(마지막은 예약 시작)가 지났으면 오지 않는다(#1023 서-10)
        expiresAt: new Date(reminder.startAt.getTime() - nextMinutes * MINUTE_MS),
      });
    }
  }
  return items;
}

/**
 * 지금 보낼 리마인드를 모두 보낸다. NOTIFICATION_SAVE_CHUNK건씩 알림함에 모두 넣은 뒤 푸시를 보낸다.
 * 한 묶음이 실패해도 나머지는 넣고, 실패한 묶음은 다음 실행(5분 뒤)이 다시 넣는다. 같은 리마인드는 한 번만 간다(dedupe_key).
 * hasTime이 false가 되면 멈추고, 남은 것은 다음 실행이 이어서 한다. 앞 실행이 남긴 푸시도 여기서 보낸다.
 * missedUntil은 전체 점검(A-117)으로 쉰 마지막 시각이다. 보낼 때가 그때까지 지난 리마인드는 보내지 않는다
 */
export async function sendDueReminders(
  db: Db,
  now: Date,
  {
    missedUntil = null,
    hasTime = () => true,
  }: { missedUntil?: Date | null; hasTime?: () => boolean } = {},
): Promise<ReminderSummary> {
  const items = await readDueItems(db, now, missedUntil);
  let failed = 0;
  let left = 0;
  for (let start = 0; start < items.length; start += NOTIFICATION_SAVE_CHUNK) {
    if (!hasTime()) {
      left = items.length - start;
      break;
    }
    const chunk = items.slice(start, start + NOTIFICATION_SAVE_CHUNK);
    try {
      await queueNotifications(db, {
        accountType: 'customer',
        event: EVENT,
        ad: false,
        items: chunk,
      });
    } catch (error) {
      failed += chunk.length;
      console.error(
        '[notify] 리마인드를 알림함에 넣지 못함:',
        error instanceof Error ? error.name : 'unknown',
      );
    }
  }
  const push = await drainPushQueue(db, now, { hasTime, expiringOnly: true });
  return {
    due: items.length,
    failed,
    left,
    pushSent: push.sent,
    pushFailed: push.failed,
    pushLeft: push.left,
  };
}
