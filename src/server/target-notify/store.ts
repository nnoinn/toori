// 대상 지정 알림(A-109)의 DB 읽기·쓰기. 서버 함수(admin.ts)와 응답 뒤 푸시(send.ts)만 부른다.
// 고객: 탈퇴하지 않은 고객 계정. 광고성이면 광고성 정보 수신(marketing) 동의가 켜져 있어야 하고(철회하지 않은 동의가 있음, 관심 알림과 같은 기준),
//       지역을 고르면 그 지역이 관심 동네에 있어야 한다.
// 원장님: 탈퇴하지 않은 원장님 계정이고 입점 승인된 샵이 있어야 한다. 지역·업종은 그 샵 기준이다.
// 특정 계정: 그 계정 하나(탈퇴하지 않았으면). 원장님은 승인 전·반려여도 받는다(입점 심사 안내 등).

import 'server-only';

import { and, asc, count, eq, exists, inArray, isNull, type SQL, sql } from 'drizzle-orm';

import type { getDb } from '@/db';
import {
  customers,
  interestAreas,
  notifications,
  owners,
  pushSubscriptions,
  shops,
  termsAgreements,
} from '@/db/schema';
import { sendingMark } from '@/server/notifications/push-sending';

import {
  TARGET_NOTIFY_EVENT,
  type TargetAudience,
  type TargetFilter,
  targetNotifyDedupeKey,
} from './rules';

type Db = ReturnType<typeof getDb>;
type DbReader = Pick<Db, 'select'>;
type DbWriter = Pick<Db, 'insert' | 'select' | 'selectDistinct' | 'update'>;

const one = sql`1`;

function customerConditions(db: DbReader, filter: TargetFilter): SQL[] {
  const conditions: SQL[] = [isNull(customers.withdrawnAt)];
  if (filter.accountIds !== null) conditions.push(inArray(customers.id, filter.accountIds));
  if (filter.kind === 'ad') {
    conditions.push(
      exists(
        db
          .select({ one })
          .from(termsAgreements)
          .where(
            and(
              eq(termsAgreements.userId, customers.userId),
              eq(termsAgreements.accountType, 'customer'),
              eq(termsAgreements.termsType, 'marketing'),
              isNull(termsAgreements.withdrawnAt),
            ),
          ),
      ),
    );
  }
  if (filter.regionCodes.length > 0) {
    conditions.push(
      exists(
        db
          .select({ one })
          .from(interestAreas)
          .where(
            and(
              eq(interestAreas.customerId, customers.id),
              inArray(interestAreas.sigunguCode, filter.regionCodes),
            ),
          ),
      ),
    );
  }
  return conditions;
}

function ownerConditions(db: DbReader, filter: TargetFilter): SQL[] {
  const conditions: SQL[] = [isNull(owners.withdrawnAt)];
  if (filter.accountIds !== null) {
    conditions.push(inArray(owners.id, filter.accountIds));
    return conditions;
  }
  const shopConditions: SQL[] = [eq(shops.ownerId, owners.id), eq(shops.status, 'approved')];
  if (filter.regionCodes.length > 0) {
    shopConditions.push(inArray(shops.sigunguCode, filter.regionCodes));
  }
  if (filter.categories.length > 0) shopConditions.push(inArray(shops.category, filter.categories));
  conditions.push(
    exists(
      db
        .select({ one })
        .from(shops)
        .where(and(...shopConditions)),
    ),
  );
  return conditions;
}

/** 조건에 맞는 받을 사람 수 */
export async function countTargetRecipients(db: DbReader, filter: TargetFilter): Promise<number> {
  const [row] =
    filter.audience === 'customer'
      ? await db
          .select({ n: count() })
          .from(customers)
          .where(and(...customerConditions(db, filter)))
      : await db
          .select({ n: count() })
          .from(owners)
          .where(and(...ownerConditions(db, filter)));
  return row?.n ?? 0;
}

/** 조건에 맞는 받을 사람의 로그인 id(profiles.id). 계정을 만든 순서로 limit명까지 */
export async function selectTargetRecipients(
  db: DbReader,
  filter: TargetFilter,
  limit: number,
): Promise<string[]> {
  const rows =
    filter.audience === 'customer'
      ? await db
          .select({ userId: customers.userId })
          .from(customers)
          .where(and(...customerConditions(db, filter)))
          .orderBy(asc(customers.createdAt), asc(customers.id))
          .limit(limit)
      : await db
          .select({ userId: owners.userId })
          .from(owners)
          .where(and(...ownerConditions(db, filter)))
          .orderBy(asc(owners.createdAt), asc(owners.id))
          .limit(limit);
  return rows.map((row) => row.userId);
}

export type InsertedTargetNotification = {
  id: string;
  userId: string;
  /** 푸시를 켜 둔 기기가 있으면 sending(응답 뒤 보낸다), 없으면 no_device(알림함에만) */
  status: 'sending' | 'no_device';
};

/**
 * 받을 사람마다 알림함에 알림을 넣는다(notify와 같은 모양, #371). 같은 보내기에서 한 사람에게 한 번만(dedupe_key).
 * 푸시를 켜 둔 기기가 있는 사람은 먼저 failed와 보내는 중 표시로 적고 응답 뒤 보낸다(한 기기라도 받으면 sent로 바꾼다, #1023 서-12)
 */
export async function insertTargetNotifications(
  db: DbWriter,
  input: {
    sendId: string;
    audience: TargetAudience;
    userIds: readonly string[];
    message: { title: string; body: string; url: string };
  },
): Promise<InsertedTargetNotification[]> {
  if (input.userIds.length === 0) return [];
  const devices = await db
    .selectDistinct({ userId: pushSubscriptions.userId })
    .from(pushSubscriptions)
    .where(
      and(
        eq(pushSubscriptions.accountType, input.audience),
        inArray(pushSubscriptions.userId, [...input.userIds]),
      ),
    );
  const sending = sendingMark(new Date());
  const withDevice = new Set(devices.map((row) => row.userId));
  const rows = await db
    .insert(notifications)
    .values(
      input.userIds.map((userId) => ({
        userId,
        accountType: input.audience,
        event: TARGET_NOTIFY_EVENT,
        dedupeKey: targetNotifyDedupeKey(input.sendId, input.audience, userId),
        channel: 'web_push',
        payload: input.message,
        status: withDevice.has(userId) ? 'failed' : 'no_device',
        error: withDevice.has(userId) ? sending : null,
      })),
    )
    .onConflictDoNothing({
      target: [notifications.dedupeKey, notifications.userId, notifications.accountType],
    })
    .returning({
      id: notifications.id,
      userId: notifications.userId,
      status: notifications.status,
    });
  return rows.map((row) => ({
    id: row.id,
    userId: row.userId,
    status: row.status === 'no_device' ? 'no_device' : 'sending',
  }));
}

/** 푸시를 한 기기도 받지 못한 알림을 failed로 바꾼다(운영자가 알림 확인 화면에서 다시 보낼 수 있다, #373 ⑤) */
export async function markTargetNotificationFailed(
  db: Pick<Db, 'update'>,
  notificationId: string,
  error: string,
): Promise<void> {
  await db
    .update(notifications)
    .set({ status: 'failed', error })
    .where(eq(notifications.id, notificationId));
}
