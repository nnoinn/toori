// 활동이 줄어든 샵(A-112) 조회. 운영자 첫 화면 카드와 목록 /admin/shops/inactive가 쓴다.
// 승인된 샵 중 마지막으로 올린 매물(하나짜리 매물·시간대 매물을 올린 시각 중 늦은 것)이, 매물이 없으면 승인된 시각이
// INACTIVE_SHOP_DAYS(14일)보다 오래된 샵이다. 게시를 멈춘 샵(#373 ④)은 '게시 멈춘 샵' 카드에 따로 있어서 뺀다(🟡).
// 시간대 매물의 칸(slots.window_id)은 예약될 때 생겨서 매물을 올린 것으로 세지 않는다.

import 'server-only';

import {
  and,
  asc,
  count,
  desc,
  eq,
  exists,
  gt,
  inArray,
  isNull,
  max,
  not,
  type SQL,
  sql,
} from 'drizzle-orm';

import type { getDb } from '@/db';
import { adminActions, adminProfiles, shops, slots, slotWindows } from '@/db/schema';
import type { ShopCategory } from '@/server/policy/catalog';
import {
  inactiveCutoff,
  SHOP_CONTACTED_ACTION,
  SHOP_TARGET_TYPE,
} from '@/server/admin/inactive-shops-rules';
import { TARGET_NOTIFY_ACTION } from '@/server/target-notify/rules';

import { isInRegion, sortedBy } from '../../filter-condition';
import type { ListSort } from '../../list-sort';
import { ADMIN_PAGE_SIZE, type PageResult, toPage } from '../../lookup';
import { INACTIVE_SORT, type InactiveSortColumn } from './format';

type DbReader = Pick<ReturnType<typeof getDb>, 'select' | 'selectDistinctOn'>;

export type InactiveShop = {
  shopId: string;
  name: string;
  category: ShopCategory;
  sigungu: string;
  /** 마지막으로 매물을 올린 시각. 한 번도 올리지 않았으면 null */
  lastSlotAt: Date | null;
  /** 활동이 멈춘 기준 시각: lastSlotAt, 없으면 승인된 시각 */
  since: Date;
};

export type InactiveShopDetail = InactiveShop & {
  /** 운영자가 이 샵 원장님에게 마지막으로 대상 알림(A-109)을 보낸 시각 */
  lastNoticeAt: Date | null;
  /** 마지막 [연락함] */
  lastContact: { at: Date; adminName: string | null; memo: string | null } | null;
};

/** 샵마다 마지막으로 올린 매물과 기준 시각, 활동이 줄어든 샵 조건 */
function inactiveQueryParts(db: DbReader, now: Date) {
  const single = db
    .select({ shopId: slots.shopId, at: max(slots.createdAt).as('single_at') })
    .from(slots)
    .where(isNull(slots.windowId))
    .groupBy(slots.shopId)
    .as('last_single');
  const window = db
    .select({ shopId: slotWindows.shopId, at: max(slotWindows.createdAt).as('window_at') })
    .from(slotWindows)
    .groupBy(slotWindows.shopId)
    .as('last_window');
  // greatest는 null을 건너뛰고, 둘 다 없으면 null이다
  const lastSlotAt = sql<Date | null>`greatest(${single.at}, ${window.at})`.mapWith(
    shops.appliedAt,
  );
  const since =
    sql<Date>`coalesce(greatest(${single.at}, ${window.at}), ${shops.reviewedAt}, ${shops.appliedAt})`.mapWith(
      shops.appliedAt,
    );
  const cutoff = inactiveCutoff(now);
  const where: SQL = and(
    eq(shops.status, 'approved'),
    isNull(shops.publishPausedAt),
    sql`${since} < ${cutoff.toISOString()}::timestamptz`,
  ) as SQL;
  return { single, window, lastSlotAt, since, where, cutoff };
}

/** [연락함]을 cutoff 뒤에 남긴 샵 */
function contactedAfter(db: DbReader, cutoff: Date): SQL {
  return exists(
    db
      .select({ one: sql`1` })
      .from(adminActions)
      .where(
        and(
          eq(adminActions.action, SHOP_CONTACTED_ACTION),
          eq(adminActions.targetType, SHOP_TARGET_TYPE),
          eq(adminActions.targetId, shops.id),
          gt(adminActions.createdAt, cutoff),
        ),
      ),
  );
}

type InactiveOptions = {
  /** [연락함]을 남긴 지 얼마 안 된 샵은 뺀다 */
  skipRecentlyContacted?: boolean;
  category?: ShopCategory | null;
  region?: string | null;
  /** 안 주면 오래 멈춘 샵부터 */
  sort?: ListSort<InactiveSortColumn>;
};

/** 전체 수를 센 뒤 range가 정한 줄만 읽는다. 정렬한 값이 같으면 오래 멈춘 샵, 샵 이름, 번호 순서다 */
async function selectInactive(
  db: DbReader,
  now: Date,
  options: InactiveOptions,
  range: (total: number) => { limit: number; offset: number },
): Promise<{ total: number; shops: (InactiveShop & { ownerId: string })[] }> {
  const parts = inactiveQueryParts(db, now);
  const where = and(
    parts.where,
    options.skipRecentlyContacted ? not(contactedAfter(db, parts.cutoff)) : undefined,
    options.category ? eq(shops.category, options.category) : undefined,
    isInRegion(options.region),
  );
  const { column, direction } = options.sort ?? INACTIVE_SORT.initial;
  const [{ total }] = await db
    .select({ total: count() })
    .from(shops)
    .leftJoin(parts.single, eq(parts.single.shopId, shops.id))
    .leftJoin(parts.window, eq(parts.window.shopId, shops.id))
    .where(where);
  const { limit, offset } = range(total);
  const rows = await db
    .select({
      shopId: shops.id,
      ownerId: shops.ownerId,
      name: shops.name,
      category: shops.category,
      sigungu: shops.sigungu,
      lastSlotAt: parts.lastSlotAt,
      since: parts.since,
    })
    .from(shops)
    .leftJoin(parts.single, eq(parts.single.shopId, shops.id))
    .leftJoin(parts.window, eq(parts.window.shopId, shops.id))
    .where(where)
    .orderBy(
      sortedBy(column === 'shop' ? shops.name : parts.since, direction),
      asc(parts.since),
      asc(shops.name),
      asc(shops.id),
    )
    .limit(limit)
    .offset(offset);
  return {
    total,
    shops: rows.map((row) => ({ ...row, category: row.category as ShopCategory })),
  };
}

/**
 * 운영자 첫 화면 카드: [연락함]을 남긴 지 INACTIVE_SHOP_DAYS가 안 된 샵은 세지 않는다(🟡).
 * 오래 멈춘 샵부터 limit곳까지와 전체 수
 */
export async function selectInactiveShopsForHome(
  db: DbReader,
  now: Date,
  limit: number,
): Promise<{ total: number; shops: InactiveShop[] }> {
  const result = await selectInactive(db, now, { skipRecentlyContacted: true }, () => ({
    limit,
    offset: 0,
  }));
  return {
    total: result.total,
    shops: result.shops.map((shop) => ({
      shopId: shop.shopId,
      name: shop.name,
      category: shop.category,
      sigungu: shop.sigungu,
      lastSlotAt: shop.lastSlotAt,
      since: shop.since,
    })),
  };
}

/** 목록: 업종과 지역으로 거르고 한 쪽(ADMIN_PAGE_SIZE)씩, 마지막 대상 알림·[연락함]과 함께(#1010, #1075) */
export async function selectInactiveShops(
  db: DbReader,
  now: Date,
  {
    page: requestedPage = 1,
    ...options
  }: Omit<InactiveOptions, 'skipRecentlyContacted'> & {
    page?: number;
  } = {},
): Promise<PageResult<InactiveShopDetail>> {
  const result = await selectInactive(db, now, options, (total) => ({
    limit: ADMIN_PAGE_SIZE,
    offset: toPage(total, requestedPage).offset,
  }));
  const { total } = result;
  const { page, pageCount } = toPage(total, requestedPage);
  const shopIds = result.shops.map((shop) => shop.shopId);
  const ownerIds = result.shops.map((shop) => shop.ownerId);
  if (shopIds.length === 0) return { rows: [], total, page, pageCount };

  const contacts = await db
    .selectDistinctOn([adminActions.targetId], {
      shopId: adminActions.targetId,
      at: adminActions.createdAt,
      memo: adminActions.memo,
      adminName: adminProfiles.name,
    })
    .from(adminActions)
    .leftJoin(adminProfiles, eq(adminProfiles.userId, adminActions.adminId))
    .where(
      and(
        eq(adminActions.action, SHOP_CONTACTED_ACTION),
        eq(adminActions.targetType, SHOP_TARGET_TYPE),
        inArray(adminActions.targetId, shopIds),
      ),
    )
    .orderBy(adminActions.targetId, desc(adminActions.createdAt), desc(adminActions.id));
  const notices = await db
    .selectDistinctOn([adminActions.targetId], {
      ownerId: adminActions.targetId,
      at: adminActions.createdAt,
    })
    .from(adminActions)
    .where(
      and(
        eq(adminActions.action, TARGET_NOTIFY_ACTION),
        eq(adminActions.targetType, 'owner'),
        inArray(adminActions.targetId, ownerIds),
      ),
    )
    .orderBy(adminActions.targetId, desc(adminActions.createdAt), desc(adminActions.id));

  const contactByShop = new Map(contacts.map((row) => [row.shopId, row]));
  const noticeByOwner = new Map(notices.map((row) => [row.ownerId, row.at]));
  return {
    total,
    page,
    pageCount,
    rows: result.shops.map(({ ownerId, ...shop }) => {
      const contact = contactByShop.get(shop.shopId);
      return {
        ...shop,
        lastNoticeAt: noticeByOwner.get(ownerId) ?? null,
        lastContact: contact
          ? { at: contact.at, adminName: contact.adminName, memo: contact.memo }
          : null,
      };
    }),
  };
}
