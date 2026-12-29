// 관심 동네·팔로우한 샵 새 매물 알림(slot.digest)에 쓸 고객과 매물 읽기 (C-601·C-209, W17 ②, #270). 서버에서만 부른다.
// 받을 고객이 많아도 되게 매물은 한 번만 읽고, 고객은 묶어서 읽는다(NOTI-28, #1023 서-18). 보내기는 digest.ts가 한다.

import 'server-only';

import {
  and,
  asc,
  count,
  eq,
  exists,
  gt,
  inArray,
  isNull,
  lte,
  max,
  notExists,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';

import type { getDb } from '@/db';
import {
  customers,
  favorites,
  interestAreas,
  notifications,
  shops,
  slots,
  termsAgreements,
} from '@/db/schema';
import { slotStatusIs } from '@/features/slot-status/slot-status-sql';
import { customerVisibleShop } from '@/server/shops/visibility';

type DbReader = Pick<ReturnType<typeof getDb>, 'select'>;

export type DigestCustomer = { customerId: string; userId: string };

/** 새로 올라온 매물을 샵마다 센 것. 신규 고객 전용 매물은 보이지 않는 고객이 있어서 따로 센다 */
export type DigestShopSlots = {
  shopId: string;
  sigunguCode: string;
  /** shops.sigungu. 동네 목록에 없는 코드일 때 이름으로 쓴다 */
  sigungu: string;
  newCustomerOnly: boolean;
  count: number;
  maxDiscount: number;
};

/** 고객의 관심 동네 코드와, 새 매물이 있는 팔로우한 샵 */
export type DigestInterests = { areaCodes: Set<string>; favoriteShopIds: Set<string> };

const EVENT = 'slot.digest';

/** 고객마다 하루 한 번. dateKey는 한국 날짜(YYYY-MM-DD) */
export function digestDedupeKey(customerId: string, dateKey: string): string {
  return `${EVENT}:customer:${customerId}:${dateKey}`;
}

/**
 * 게시 시각이 since 뒤이고 지금 게시중인 매물을 샵마다 센다. 승인된 샵만 본다(고객 목록과 같은 조건, #270).
 * 게시 시각이 아직 오지 않은 매물은 넣지 않는다(#282). 신규 고객 전용 매물을 이 고객에게 알릴지는 digest.ts가 고객마다 정한다(#49)
 */
export async function readDigestShopSlots(
  db: DbReader,
  input: { since: Date; now: Date },
): Promise<DigestShopSlots[]> {
  const { since, now } = input;
  return db
    .select({
      shopId: shops.id,
      sigunguCode: shops.sigunguCode,
      sigungu: shops.sigungu,
      newCustomerOnly: slots.newCustomerOnly,
      count: count(),
      maxDiscount: sql<number>`${max(slots.discountRate)}`,
    })
    .from(slots)
    .innerJoin(shops, eq(shops.id, slots.shopId))
    .where(
      and(
        slotStatusIs('published', now),
        gt(slots.publishAt, since),
        lte(slots.publishAt, now),
        customerVisibleShop(),
      ),
    )
    .groupBy(shops.id, slots.newCustomerOnly);
}

type DigestTarget = {
  dateKey: string;
  /** 새 매물이 있는 시·군·구 코드와 샵 */
  sigunguCodes: readonly string[];
  shopIds: readonly string[];
  /** 이 고객 다음부터. 처음이면 null */
  after: string | null;
};

/**
 * 오늘 알림을 받을 수 있는 고객: '관심 동네·팔로우한 샵 새 매물 알림' 동의(interest_alert)가 켜져 있고,
 * 관심 동네나 팔로우한 샵에 새 매물이 있고, 오늘 아직 이 알림을 받지 않았다.
 * 푸시 알림을 켠 기기는 보지 않는다. 기기가 없어도 알림함에 남는다(#371, NOTI-05)
 */
function digestTarget(db: DbReader, input: DigestTarget): SQL | undefined {
  const { dateKey, sigunguCodes, shopIds, after } = input;
  const one = { one: sql`1` };
  const consented = db
    .select(one)
    .from(termsAgreements)
    .where(
      and(
        eq(termsAgreements.userId, customers.userId),
        eq(termsAgreements.accountType, 'customer'),
        eq(termsAgreements.termsType, 'interest_alert'),
        isNull(termsAgreements.withdrawnAt),
      ),
    );
  const hasArea = db
    .select(one)
    .from(interestAreas)
    .where(
      and(
        eq(interestAreas.customerId, customers.id),
        inArray(interestAreas.sigunguCode, [...sigunguCodes]),
      ),
    );
  const hasFavorite = db
    .select(one)
    .from(favorites)
    .where(and(eq(favorites.customerId, customers.id), inArray(favorites.shopId, [...shopIds])));
  const sentToday = db
    .select(one)
    .from(notifications)
    .where(
      eq(
        notifications.dedupeKey,
        sql`${`${EVENT}:customer:`} || ${customers.id}::text || ${`:${dateKey}`}`,
      ),
    );
  return and(
    after === null ? undefined : gt(customers.id, after),
    exists(consented),
    or(exists(hasArea), exists(hasFavorite)),
    notExists(sentToday),
  );
}

/** 오늘 알림을 받을 수 있는 고객을 고객 id 순서로 limit명까지. 마지막 고객의 id를 after로 넘겨 이어서 읽는다 */
export async function readDigestCustomers(
  db: DbReader,
  input: DigestTarget & { limit: number },
): Promise<DigestCustomer[]> {
  return db
    .select({ customerId: customers.id, userId: customers.userId })
    .from(customers)
    .where(digestTarget(db, input))
    .orderBy(asc(customers.id))
    .limit(input.limit);
}

/** after 다음으로 남은 고객 수. 시간이 다 돼서 멈출 때만 센다 */
export async function countDigestCustomers(db: DbReader, input: DigestTarget): Promise<number> {
  const [row] = await db.select({ n: count() }).from(customers).where(digestTarget(db, input));
  return row?.n ?? 0;
}

/** 고객마다 관심 동네와, shopIds 중 팔로우한 샵 */
export async function readDigestInterests(
  db: DbReader,
  input: { customerIds: readonly string[]; shopIds: readonly string[] },
): Promise<Map<string, DigestInterests>> {
  const customerIds = [...input.customerIds];
  const [areas, follows] = await Promise.all([
    db
      .select({ customerId: interestAreas.customerId, code: interestAreas.sigunguCode })
      .from(interestAreas)
      .where(inArray(interestAreas.customerId, customerIds)),
    db
      .select({ customerId: favorites.customerId, shopId: favorites.shopId })
      .from(favorites)
      .where(
        and(
          inArray(favorites.customerId, customerIds),
          inArray(favorites.shopId, [...input.shopIds]),
        ),
      ),
  ]);
  const interests = new Map<string, DigestInterests>(
    customerIds.map((id) => [id, { areaCodes: new Set(), favoriteShopIds: new Set() }]),
  );
  for (const { customerId, code } of areas) interests.get(customerId)?.areaCodes.add(code);
  for (const { customerId, shopId } of follows) {
    interests.get(customerId)?.favoriteShopIds.add(shopId);
  }
  return interests;
}
