// 여러 사람에게 보내는 알림을 묶어서 저장하고, 푸시 차례를 기다리는 알림을 꺼내고 끝내는 DB 읽기·쓰기 (NOTI-23, #1023 서-18).
// 서버에서만 부른다. 꺼내서 보내는 것은 push-queue.ts다.

import 'server-only';

import { and, asc, count, eq, gt, inArray, type SQL, sql } from 'drizzle-orm';

import type { getDb } from '@/db';
import { type AccountType, notifications, pushSubscriptions } from '@/db/schema';
import { addHours } from '@/lib/time';
import { NOTIFICATION_SAVE_CHUNK, PUSH_QUEUE_HOURS } from '@/server/policy/notifications';

import { QUEUED_PREFIX, queuedMark, QUIET_PUSH_ERROR, sendingMark } from './push-sending';

type Db = ReturnType<typeof getDb>;

/** 한 사람에게 보낼 알림 */
export type QueueItem = {
  userId: string;
  /** 같은 값으로는 한 사람에게 한 번만 저장한다 */
  dedupeKey: string;
  title: string;
  body: string;
  /** 알림을 누르면 열 주소 */
  url: string;
  /** 이 시각이 지나면 소용없는 알림(예약 리마인드). notify의 expiresAt과 같다. 푸시는 이 시각이 가까운 것부터 보낼 수 있다 */
  expiresAt?: Date;
};

/**
 * 받을 사람마다 알림함에 알림을 넣는다(notify와 같은 모양). 사람 수에 제한이 없고 NOTIFICATION_SAVE_CHUNK명씩 묶어서 저장한다.
 * 푸시를 켜 둔 기기가 있는 사람은 차례를 기다리는 중으로 적고, 없으면 no_device로 둔다. 푸시는 drainPushQueue가 보낸다.
 * ad는 광고성 알림인지다. 광고성이면 밤 9시~아침 8시에는 푸시를 보내지 않는다.
 * 새로 저장한 수(saved, 이미 받은 사람은 빠진다)와 그중 푸시를 기다리는 수(queued)를 돌려준다
 */
export async function queueNotifications(
  db: Pick<Db, 'insert' | 'selectDistinct'>,
  input: { accountType: AccountType; event: string; ad: boolean; items: readonly QueueItem[] },
): Promise<{ saved: number; queued: number }> {
  const { accountType, event, ad, items } = input;
  const mark = queuedMark(new Date());
  const total = { saved: 0, queued: 0 };
  for (let start = 0; start < items.length; start += NOTIFICATION_SAVE_CHUNK) {
    const chunk = items.slice(start, start + NOTIFICATION_SAVE_CHUNK);
    const devices = await db
      .selectDistinct({ userId: pushSubscriptions.userId })
      .from(pushSubscriptions)
      .where(
        and(
          eq(pushSubscriptions.accountType, accountType),
          inArray(
            pushSubscriptions.userId,
            chunk.map((item) => item.userId),
          ),
        ),
      );
    const withDevice = new Set(devices.map((row) => row.userId));
    const saved = await db
      .insert(notifications)
      .values(
        chunk.map(({ userId, dedupeKey, title, body, url, expiresAt }) => ({
          userId,
          accountType,
          event,
          dedupeKey,
          channel: 'web_push',
          payload: {
            title,
            body,
            url,
            ...(ad && { ad: true }),
            ...(expiresAt && { expiresAt: expiresAt.toISOString() }),
          },
          ...(withDevice.has(userId)
            ? { status: 'failed', error: mark }
            : { status: 'no_device', error: null }),
        })),
      )
      .onConflictDoNothing({
        target: [notifications.dedupeKey, notifications.userId, notifications.accountType],
      })
      .returning({ status: notifications.status });
    total.saved += saved.length;
    total.queued += saved.filter((row) => row.status === 'failed').length;
  }
  return total;
}

/** 차례를 기다리는 알림. PUSH_QUEUE_HOURS가 지난 것은 늦어서 보내지 않는다(보내지 못함에 남는다) */
function waiting(now: Date): SQL | undefined {
  return and(
    eq(notifications.status, 'failed'),
    // 값이 아니라 글자 그대로 넣는다. 이 조건으로 만든 인덱스를 DB가 쓸 수 있다
    sql`${notifications.error} like ${sql.raw(`'${QUEUED_PREFIX}%'`)}`,
    gt(notifications.createdAt, addHours(now, -PUSH_QUEUE_HOURS)),
  );
}

const isAd = sql`coalesce(${notifications.payload} ->> 'ad', '') = 'true'`;
/** 때가 지나면 소용없는 알림이 소용없어지는 시각. toISOString으로 적어서 글자 순서가 시각 순서다. 없으면 null */
const expiry = sql`${notifications.payload} ->> 'expiresAt'`;
const isExpiring = sql`${expiry} is not null`;

export type QueuedPush = { id: string; userId: string; accountType: AccountType; payload: unknown };

/**
 * 차례를 기다리는 알림을 먼저 저장한 것부터 limit개까지 꺼내 보내는 중으로 바꾼다.
 * 줄을 잠그고 남이 잡은 줄은 건너뛰어서, 두 곳에서 동시에 꺼내도 같은 알림을 같이 꺼내지 않는다.
 * ads가 false면 광고성 알림은 꺼내지 않는다(밤).
 * expiringOnly면 때가 지나면 소용없는 알림(예약 리마인드)만, 그때가 가까운 것부터 꺼낸다
 */
export async function claimQueuedPushes(
  db: Pick<Db, 'transaction'>,
  input: { now: Date; limit: number; ads: boolean; expiringOnly?: boolean },
): Promise<QueuedPush[]> {
  const { now, limit, ads, expiringOnly = false } = input;
  return db.transaction(async (tx) => {
    const rows = await tx
      .select({
        id: notifications.id,
        userId: notifications.userId,
        accountType: notifications.accountType,
        payload: notifications.payload,
      })
      .from(notifications)
      .where(
        and(
          waiting(now),
          ads ? undefined : sql`not (${isAd})`,
          expiringOnly ? isExpiring : undefined,
        ),
      )
      .orderBy(
        ...(expiringOnly ? [asc(expiry)] : []),
        asc(notifications.createdAt),
        asc(notifications.id),
      )
      .limit(limit)
      .for('update', { skipLocked: true });
    if (rows.length === 0) return [];
    await tx
      .update(notifications)
      .set({ error: sendingMark(now) })
      .where(
        inArray(
          notifications.id,
          rows.map((row) => row.id),
        ),
      );
    return rows.map((row) => ({ ...row, accountType: row.accountType as AccountType }));
  });
}

/** 밤이 돼서 보낼 수 없는 광고성 푸시를 끝낸다. 알림함에는 그대로 있다. 끝낸 수를 돌려준다 */
export async function closeQuietPushes(db: Pick<Db, 'update'>, now: Date): Promise<number> {
  const rows = await db
    .update(notifications)
    .set({ error: QUIET_PUSH_ERROR })
    .where(and(waiting(now), isAd))
    .returning({ id: notifications.id });
  return rows.length;
}

/** 차례를 기다리는 알림 수. expiringOnly면 때가 지나면 소용없는 알림만 센다 */
export async function countQueuedPushes(
  db: Pick<Db, 'select'>,
  now: Date,
  { expiringOnly = false }: { expiringOnly?: boolean } = {},
): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(notifications)
    .where(and(waiting(now), expiringOnly ? isExpiring : undefined));
  return row?.n ?? 0;
}

/** 보낸 결과. result는 'sent' 또는 받지 못한 까닭 */
export type PushOutcome = { id: string; result: string };

/** 보낸 결과를 한꺼번에 적는다. 한 기기라도 받았으면 sent, 아니면 failed와 까닭 */
export async function markPushOutcomes(
  db: Pick<Db, 'update'>,
  outcomes: readonly PushOutcome[],
): Promise<void> {
  const byResult = new Map<string, string[]>();
  for (const { id, result } of outcomes) {
    byResult.set(result, [...(byResult.get(result) ?? []), id]);
  }
  for (const [result, ids] of byResult) {
    await db
      .update(notifications)
      .set(
        result === 'sent' ? { status: 'sent', error: null } : { status: 'failed', error: result },
      )
      .where(inArray(notifications.id, ids));
  }
}
