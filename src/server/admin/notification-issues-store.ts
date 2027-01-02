// 운영자 알림 목록(#373 ⑤)의 종류마다 건수. '알림' 메뉴의 탭이 쓴다. 검색·거르기에 맞는 수는 알림 목록 화면의 queries.ts가 센다. 서버에서만 부른다.
// 알림함 기간(최근 NOTIFICATION_INBOX_DAYS일) 안의 보내지 못함·기기 없음 알림만 본다. 지금 보내는 중인 알림은 뺀다. 받는 사람은 읽지 않는다.

import 'server-only';

import { and, count, gte, inArray, type SQL } from 'drizzle-orm';

import type { getDb } from '@/db';
import { notifications } from '@/db/schema';
import { inboxStart } from '@/server/notifications/inbox-store';
import { notSendingNow } from '@/server/notifications/push-sending-store';

type DbReader = Pick<ReturnType<typeof getDb>, 'select'>;

/** 알림 목록 화면의 두 종류: 보내지 못함 / 기기 없음 */
export const NOTIFICATION_ISSUE_STATUSES = ['failed', 'no_device'] as const;
export type NotificationIssueStatus = (typeof NOTIFICATION_ISSUE_STATUSES)[number];

/** 알림함 기간 안의 보내지 못함·기기 없음 알림. 지금 보내는 중인 알림은 뺀다 */
export function issuesIn(now: Date): SQL | undefined {
  return and(
    inArray(notifications.status, [...NOTIFICATION_ISSUE_STATUSES]),
    gte(notifications.createdAt, inboxStart(now)),
    notSendingNow(now),
  );
}

/** 종류마다 건수(알림함 기간 안) */
export async function countNotificationIssues(
  db: DbReader,
  now: Date,
): Promise<Record<NotificationIssueStatus, number>> {
  const rows = await db
    .select({ status: notifications.status, total: count() })
    .from(notifications)
    .where(issuesIn(now))
    .groupBy(notifications.status);
  const counts: Record<NotificationIssueStatus, number> = { failed: 0, no_device: 0 };
  for (const row of rows) {
    if (row.status === 'failed' || row.status === 'no_device') counts[row.status] = row.total;
  }
  return counts;
}
