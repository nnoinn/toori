// 조건 알림(C-604 ②, 연결 26 #750)에 쓸 매물과 손님 읽기. 서버에서만 부른다. 맞추기는 condition-alert-rules.ts,
// 보내기는 condition-alerts.ts가 한다.

import 'server-only';

import { and, asc, eq, exists, gte, inArray, isNull, type SQL, sql } from 'drizzle-orm';

import type { getDb } from '@/db';
import {
  alertConditions,
  customers,
  notifications,
  shops,
  slots,
  slotWindows,
  termsAgreements,
} from '@/db/schema';
import type { TermsType } from '@/db/schema/accounts';
import { slotStatusIs } from '@/features/slot-status/slot-status-sql';
import { customerVisibleShop } from '@/server/shops/visibility';
import { openWindowFor, readWindowMenus } from '@/server/slot-windows/store';

import type { AlertCondition } from './alert-condition-rules';
import { readAlertConditionsByCustomer } from './alert-condition-store';
import { type AlertItem, MORNING_ALERT_EVENT } from './condition-alert-rules';

type DbReader = Pick<ReturnType<typeof getDb>, 'select'>;

/** 조건 알림을 받을 수 있는 손님 하나 */
export type AlertTarget = {
  customerId: string;
  userId: string;
  /** '밤에도 받기'(night_alert) 동의를 켰는지 */
  nightAlert: boolean;
  /** 만든 순서 */
  conditions: AlertCondition[];
};

/** 읽을 매물을 좁히는 값(방금 저장한 매물만 보낼 때). 없으면 게시 시각으로만 고른다 */
export type AlertItemScope = { slotIds: readonly string[]; windowIds: readonly string[] };

/**
 * 조건 알림에서 한 시술 매물의 게시 시각: 게시 시각과 다시 연 시각(reopened_at) 중 늦은 것(#750 12/11).
 * 다시 열린 매물을 새로 게시된 매물처럼 맞추고 밤·아침 규칙도 같게 한다. greatest는 빈 값을 건너뛴다
 */
function slotAlertPublishAt(): SQL<Date> {
  return sql<Date>`greatest(${slots.publishAt}, ${slots.reopenedAt})`.mapWith(slots.publishAt);
}

/**
 * 지금 게시중이고 since 뒤에 게시된 매물(한 시술 매물은 다시 열린 것 포함, 다시 연 시각을 게시 시각으로 돌려준다). 고객 목록과 같은 기준이다: 한 시술 매물(시간대 안 칸은 빼고)과 시간대,
 * 승인된 샵만. 신규 고객 전용인지는 값으로 돌려주고 손님마다 부른 쪽이 거른다. 게시 시각 순서
 */
export async function readAlertItems(
  db: DbReader,
  input: { since: Date; now: Date; scope?: AlertItemScope },
): Promise<AlertItem[]> {
  const { since, now, scope } = input;
  const slotRows =
    scope && scope.slotIds.length === 0
      ? []
      : await db
          .select({
            id: slots.id,
            shopId: shops.id,
            shopName: shops.name,
            sigunguCode: shops.sigunguCode,
            category: shops.category,
            startAt: slots.startAt,
            endAt: slots.endAt,
            publishAt: slotAlertPublishAt(),
            newCustomerOnly: slots.newCustomerOnly,
            name: slots.menuName,
            salePrice: slots.salePrice,
            discountRate: slots.discountRate,
          })
          .from(slots)
          .innerJoin(shops, eq(shops.id, slots.shopId))
          .where(
            and(
              slotStatusIs('published', now),
              isNull(slots.windowId),
              sql`${slotAlertPublishAt()} >= ${since.toISOString()}::timestamptz`,
              sql`${slotAlertPublishAt()} <= ${now.toISOString()}::timestamptz`,
              customerVisibleShop(),
              scope ? inArray(slots.id, [...scope.slotIds]) : undefined,
            ),
          )
          .orderBy(asc(slotAlertPublishAt()), asc(slots.id));

  const windowRows =
    scope && scope.windowIds.length === 0
      ? []
      : await db
          .select({
            id: slotWindows.id,
            shopId: shops.id,
            shopName: shops.name,
            sigunguCode: shops.sigunguCode,
            category: shops.category,
            startAt: slotWindows.startAt,
            endAt: slotWindows.endAt,
            publishAt: slotWindows.publishAt,
            newCustomerOnly: slotWindows.newCustomerOnly,
          })
          .from(slotWindows)
          .innerJoin(shops, eq(shops.id, slotWindows.shopId))
          .where(
            and(
              // 신규 고객 전용은 여기서 거르지 않는다(손님마다 다르다)
              openWindowFor(null, now),
              gte(slotWindows.publishAt, since),
              scope ? inArray(slotWindows.id, [...scope.windowIds]) : undefined,
            ),
          )
          .orderBy(asc(slotWindows.publishAt), asc(slotWindows.id));
  const windowMenus = await readWindowMenus(
    db,
    windowRows.map((row) => row.id),
  );

  const items: AlertItem[] = [
    ...slotRows.map(({ name, salePrice, discountRate, ...row }) => ({
      ...row,
      kind: 'slot' as const,
      services: [{ name, salePrice, discountRate }],
    })),
    ...windowRows.map((row) => ({
      ...row,
      kind: 'window' as const,
      services: (windowMenus.get(row.id) ?? []).map(({ name, salePrice, discountRate }) => ({
        name,
        salePrice,
        discountRate,
      })),
    })),
  ];
  return items.sort(
    (a, b) => a.publishAt.getTime() - b.publishAt.getTime() || a.id.localeCompare(b.id),
  );
}

/**
 * 조건 알림을 받을 수 있는 손님과 조건. 고객 id 순서.
 * 조건이 하나 이상 있고, 광고성 새 매물 알림 동의(interest_alert)를 켰고, 탈퇴하지 않은 고객(#750).
 * 푸시 알림을 켠 기기는 보지 않는다. 기기가 없어도 알림함에 남는다(NOTI-05)
 */
export async function readAlertTargets(db: DbReader): Promise<AlertTarget[]> {
  const one = { one: sql`1` };
  const consented = (termsType: TermsType) =>
    exists(
      db
        .select(one)
        .from(termsAgreements)
        .where(
          and(
            eq(termsAgreements.userId, customers.userId),
            eq(termsAgreements.accountType, 'customer'),
            eq(termsAgreements.termsType, termsType),
            isNull(termsAgreements.withdrawnAt),
          ),
        ),
    );
  const hasCondition = exists(
    db.select(one).from(alertConditions).where(eq(alertConditions.customerId, customers.id)),
  );
  const rows = await db
    .select({
      customerId: customers.id,
      userId: customers.userId,
      nightAlert: sql<boolean>`${consented('night_alert')}`,
    })
    .from(customers)
    .where(and(isNull(customers.withdrawnAt), consented('interest_alert'), hasCondition))
    .orderBy(asc(customers.id));
  const conditions = await readAlertConditionsByCustomer(
    db,
    rows.map((row) => row.customerId),
  );
  return rows.map((row) => ({ ...row, conditions: conditions.get(row.customerId) ?? [] }));
}

/**
 * 손님(user id)마다 since 뒤에 받은 아침 모음(condition_alert.morning)에 담겼던 매물 id 중 itemIds에 있는 것(#750 12/11).
 * 아침 모음은 매물마다 키를 남기지 않아서, 모음으로 받은 매물이 다시 열려도 같은 손님에게 또 가지 않게 알림 내용의 itemIds로 본다.
 * itemIds를 남기기 전(12/11 전)의 아침 모음은 담긴 매물을 알 수 없어 빠진다
 */
export async function readMorningAlertItemIds(
  db: DbReader,
  input: { userIds: readonly string[]; itemIds: readonly string[]; since: Date },
): Promise<Map<string, Set<string>>> {
  const byUser = new Map<string, Set<string>>();
  if (input.userIds.length === 0 || input.itemIds.length === 0) return byUser;
  const wanted = new Set(input.itemIds);
  const rows = await db
    .select({ userId: notifications.userId, payload: notifications.payload })
    .from(notifications)
    .where(
      and(
        eq(notifications.event, MORNING_ALERT_EVENT),
        eq(notifications.accountType, 'customer'),
        inArray(notifications.userId, [...input.userIds]),
        gte(notifications.createdAt, input.since),
        sql`${notifications.payload} -> 'itemIds' ?| array[${sql.join(
          [...wanted].map((id) => sql`${id}`),
          sql`, `,
        )}]::text[]`,
      ),
    );
  for (const row of rows) {
    const itemIds = (row.payload as { itemIds?: unknown }).itemIds;
    if (!Array.isArray(itemIds)) continue;
    const mine = byUser.get(row.userId) ?? new Set<string>();
    for (const id of itemIds) {
      if (typeof id === 'string' && wanted.has(id)) mine.add(id);
    }
    byUser.set(row.userId, mine);
  }
  return byUser;
}
