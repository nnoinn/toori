// 정가 부풀리기 의심(A-113) 조회. 운영자 첫 화면 카드, 목록 /admin/shops/price-raises, [확인함] 서버 함수가 쓴다. 서버에서만 부른다.
//
// 의심: 메뉴 정가를 올린 지 PRICE_RAISE_DAYS(7일) 안에 그 메뉴로 매물을 올렸고, 그 매물의 정가가 올리기 전 정가보다 비싸다.
//   - 정가를 내렸거나, 올렸다가 되돌린 뒤 올린 매물은 정가가 예전보다 비싸지 않아서 빠진다.
//   - 하나짜리 매물과 시간대 매물의 서비스를 모두 본다. 시간대 매물의 칸(slots.window_id)은 예약될 때 생겨서 세지 않는다.
//   - 매물을 고치면 그때의 메뉴 정가를 다시 복사한다(slot-save.ts). 그래서 정가를 올리기 전에 올린 매물을 올린 뒤에 고친 것도 본다.
//     매물에 고친 때는 따로 없어서, 매물 정가가 처음 올릴 때의 메뉴 정가와 다르고 정가를 올린 뒤 7일 안에 줄이 바뀐 것으로 가려낸다.
//     그런 매물은 정가를 올린 때에 올린 것으로 센다.
// 메뉴마다 한 줄이고, 가장 늦게 올린 의심 매물을 보여 준다. 승인된 샵만 본다. 정가 변경 기록은 DB 트리거가 남긴다(0033).

import 'server-only';

import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  gte,
  isNull,
  lt,
  max,
  min,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';
import { alias, unionAll } from 'drizzle-orm/pg-core';

import type { getDb } from '@/db';
import {
  adminActions,
  adminProfiles,
  menuPriceChanges,
  menus,
  shops,
  slots,
  slotWindowMenus,
} from '@/db/schema';
import { PRICE_RAISE_DAYS, PRICE_RAISE_LIST_DAYS } from '@/server/policy/admin';

import { MENU_TARGET_TYPE, PRICE_RAISE_CHECKED_ACTION } from './price-raises-rules';

type DbReader = Pick<ReturnType<typeof getDb>, 'select' | 'selectDistinctOn'>;

const DAY_MS = 24 * 60 * 60 * 1000;

/** 정가를 올린 뒤 의심되는 매물을 올린 메뉴 하나 */
export type PriceRaise = {
  menuId: string;
  menuName: string;
  shopId: string;
  shopName: string;
  /** 원장님이 적은 네이버 플레이스 주소(가격을 견줄 때 연다, #966) */
  naverPlaceUrl: string | null;
  /** 올리기 전 정가. 기간 안에 여러 번 올렸으면 가장 낮은 값 */
  previousListPrice: number;
  /** 마지막으로 정가를 올린 때 */
  raisedAt: Date;
  /** 가장 늦게 올린 의심 매물의 정가·할인율·할인가 */
  listPrice: number;
  discountRate: number;
  salePrice: number;
  /** 그 매물을 올린 때. 올린 뒤에 고친 매물이면 정가를 올린 때 */
  at: Date;
  /** 정가를 올리기 전에 올렸다가 올린 뒤에 고친 매물인지 */
  edited: boolean;
  /** 이 메뉴로 올린 의심 매물 수(시간대 매물은 하나로) */
  listingCount: number;
  /** 마지막 [확인함]. 없으면 null */
  lastCheck: { at: Date; adminName: string | null; memo: string | null } | null;
  /** 아직 볼 것이 있는지: [확인함]이 없거나, 그 뒤에 의심 매물을 더 올렸다 */
  needsCheck: boolean;
};

/** 의심 매물마다 한 줄 */
function suspectListings(db: DbReader, now: Date, menuId: string | undefined) {
  const raise = menuPriceChanges;
  const firstChange = alias(menuPriceChanges, 'first_change');
  const raised = and(
    gt(raise.listPrice, raise.previousListPrice),
    // 목록 기간 안에 올린 매물이 볼 수 있는 가장 이른 정가 변경
    gte(
      raise.createdAt,
      new Date(now.getTime() - (PRICE_RAISE_LIST_DAYS + PRICE_RAISE_DAYS) * DAY_MS),
    ),
    menuId === undefined ? undefined : eq(raise.menuId, menuId),
  );
  const soonAfterRaise = (
    at: typeof slots.createdAt | typeof slotWindowMenus.createdAt | typeof slots.updatedAt,
  ) =>
    sql`${at} >= ${raise.createdAt} and ${at} <= ${raise.createdAt} + make_interval(days => ${PRICE_RAISE_DAYS})`;
  // 매물을 올린 뒤 처음 바뀐 정가 기록의 '바꾸기 전 정가' = 매물을 올릴 때의 메뉴 정가
  const priceWhenPosted = db
    .select({ price: firstChange.previousListPrice })
    .from(firstChange)
    .where(and(eq(firstChange.menuId, slots.menuId), gt(firstChange.createdAt, slots.createdAt)))
    .orderBy(asc(firstChange.createdAt))
    .limit(1);
  const editedAfterRaise = and(
    lt(slots.createdAt, raise.createdAt),
    soonAfterRaise(slots.updatedAt),
    sql`${slots.listPrice} <> ${priceWhenPosted}`,
  );

  const singles = db
    .select({
      listingId: slots.id,
      menuId: slots.menuId,
      listPrice: slots.listPrice,
      discountRate: slots.discountRate,
      salePrice: slots.salePrice,
      previousListPrice: min(raise.previousListPrice).as('previous_price'),
      raisedAt: max(raise.createdAt).as('raised_at'),
      at: sql<Date>`max(greatest(${slots.createdAt}, ${raise.createdAt}))`
        .mapWith(slots.createdAt)
        .as('listed_at'),
      edited: sql<boolean>`bool_or(${slots.createdAt} < ${raise.createdAt})`.as('edited'),
    })
    .from(raise)
    .innerJoin(slots, eq(slots.menuId, raise.menuId))
    .where(
      and(
        raised,
        isNull(slots.windowId),
        gt(slots.listPrice, raise.previousListPrice),
        or(soonAfterRaise(slots.createdAt), editedAfterRaise),
      ),
    )
    .groupBy(slots.id);
  const windowServices = db
    .select({
      listingId: slotWindowMenus.id,
      menuId: slotWindowMenus.menuId,
      listPrice: slotWindowMenus.listPrice,
      discountRate: slotWindowMenus.discountRate,
      salePrice: slotWindowMenus.salePrice,
      previousListPrice: min(raise.previousListPrice).as('previous_price'),
      raisedAt: max(raise.createdAt).as('raised_at'),
      at: sql<Date>`max(${slotWindowMenus.createdAt})`
        .mapWith(slotWindowMenus.createdAt)
        .as('listed_at'),
      edited: sql<boolean>`false`.as('edited'),
    })
    .from(raise)
    .innerJoin(slotWindowMenus, eq(slotWindowMenus.menuId, raise.menuId))
    .where(
      and(
        raised,
        gt(slotWindowMenus.listPrice, raise.previousListPrice),
        soonAfterRaise(slotWindowMenus.createdAt),
      ),
    )
    .groupBy(slotWindowMenus.id);
  return unionAll(singles, windowServices).as('listing');
}

/** 메뉴마다 한 줄: 가장 늦게 올린 의심 매물과 의심 매물 수, 마지막 [확인함] */
function suspectQueryParts(db: DbReader, now: Date, menuId?: string) {
  const listing = suspectListings(db, now, menuId);
  const since = new Date(now.getTime() - PRICE_RAISE_LIST_DAYS * DAY_MS).toISOString();
  const suspect = db
    .selectDistinctOn([listing.menuId], {
      menuId: listing.menuId,
      listPrice: listing.listPrice,
      discountRate: listing.discountRate,
      salePrice: listing.salePrice,
      previousListPrice: listing.previousListPrice,
      raisedAt: listing.raisedAt,
      at: listing.at,
      edited: listing.edited,
      listingCount: sql<number>`count(*) over (partition by ${listing.menuId})`
        .mapWith(Number)
        .as('listing_count'),
    })
    .from(listing)
    .where(sql`${listing.at} >= ${since}::timestamptz`)
    .orderBy(listing.menuId, desc(listing.at), desc(listing.listingId))
    .as('suspect');
  const lastCheck = db
    .selectDistinctOn([adminActions.targetId], {
      menuId: adminActions.targetId,
      at: adminActions.createdAt,
      memo: adminActions.memo,
      adminName: adminProfiles.name,
    })
    .from(adminActions)
    .leftJoin(adminProfiles, eq(adminProfiles.userId, adminActions.adminId))
    .where(
      and(
        eq(adminActions.action, PRICE_RAISE_CHECKED_ACTION),
        eq(adminActions.targetType, MENU_TARGET_TYPE),
        menuId === undefined ? undefined : eq(adminActions.targetId, menuId),
      ),
    )
    .orderBy(adminActions.targetId, desc(adminActions.createdAt), desc(adminActions.id))
    .as('last_check');
  const needsCheck = sql<boolean>`(${lastCheck.at} is null or ${lastCheck.at} < ${suspect.at})`;
  return { suspect, lastCheck, needsCheck };
}

/** uncheckedOnly면 확인하지 않은 것만(첫 화면 카드), menuId면 그 메뉴만, region이면 그 시·군·구의 샵만(#1075) */
type PriceRaiseFilter = { uncheckedOnly?: boolean; menuId?: string; region?: string | null };

/** 승인된 샵 중 조건에 맞는 것. 수를 셀 때와 줄을 읽을 때 같이 쓴다 */
const matches = ({ uncheckedOnly, region }: PriceRaiseFilter, needsCheck: SQL): SQL | undefined =>
  and(
    eq(shops.status, 'approved'),
    uncheckedOnly ? needsCheck : undefined,
    region ? eq(shops.sigunguCode, region) : undefined,
  );

/** 정가를 올린 뒤 의심되는 매물을 올린 메뉴의 전체 수(total)와 그중 확인하지 않은 수(unchecked) */
export async function countPriceRaises(
  db: DbReader,
  now: Date,
  options: PriceRaiseFilter = {},
): Promise<{ total: number; unchecked: number }> {
  const { suspect, lastCheck, needsCheck } = suspectQueryParts(db, now, options.menuId);
  const [totals] = await db
    .select({
      total: count(),
      unchecked: sql<number>`count(*) filter (where ${needsCheck})`.mapWith(Number),
    })
    .from(suspect)
    .innerJoin(menus, eq(menus.id, suspect.menuId))
    .innerJoin(shops, eq(shops.id, menus.shopId))
    .leftJoin(lastCheck, eq(lastCheck.menuId, suspect.menuId))
    .where(matches(options, needsCheck));
  return totals;
}

/**
 * 정가를 올린 뒤 의심되는 매물을 올린 메뉴. 확인하지 않은 것을 늘 먼저 두고, 그 안에서 늦게 올린 순(oldestFirst면 먼저 올린 순)으로
 * offset건을 건너뛰고 limit건까지
 */
export async function selectPriceRaiseRows(
  db: DbReader,
  now: Date,
  options: PriceRaiseFilter & { limit: number; offset?: number; oldestFirst?: boolean },
): Promise<PriceRaise[]> {
  const { suspect, lastCheck, needsCheck } = suspectQueryParts(db, now, options.menuId);
  const rows = await db
    .select({
      menuId: suspect.menuId,
      menuName: menus.name,
      shopId: shops.id,
      shopName: shops.name,
      naverPlaceUrl: shops.naverPlaceUrl,
      previousListPrice: suspect.previousListPrice,
      raisedAt: suspect.raisedAt,
      listPrice: suspect.listPrice,
      discountRate: suspect.discountRate,
      salePrice: suspect.salePrice,
      at: suspect.at,
      edited: suspect.edited,
      listingCount: suspect.listingCount,
      checkedAt: lastCheck.at,
      checkMemo: lastCheck.memo,
      checkAdminName: lastCheck.adminName,
      needsCheck,
    })
    .from(suspect)
    .innerJoin(menus, eq(menus.id, suspect.menuId))
    .innerJoin(shops, eq(shops.id, menus.shopId))
    .leftJoin(lastCheck, eq(lastCheck.menuId, suspect.menuId))
    .where(matches(options, needsCheck))
    .orderBy(
      desc(needsCheck),
      options.oldestFirst ? asc(suspect.at) : desc(suspect.at),
      asc(suspect.menuId),
    )
    .limit(options.limit)
    .offset(options.offset ?? 0);
  return rows.map(({ checkedAt, checkMemo, checkAdminName, ...row }) => ({
    ...row,
    // 의심 매물에는 늘 정가를 올린 기록이 있다
    previousListPrice: row.previousListPrice as number,
    raisedAt: row.raisedAt as Date,
    lastCheck: checkedAt ? { at: checkedAt, adminName: checkAdminName, memo: checkMemo } : null,
  }));
}

/** 앞에서부터 limit건과 전체 수. 첫 화면 카드와 [확인함]이 쓴다 */
export async function selectPriceRaises(
  db: DbReader,
  now: Date,
  options: PriceRaiseFilter & { limit: number },
): Promise<{ total: number; unchecked: number; rows: PriceRaise[] }> {
  const rows = await selectPriceRaiseRows(db, now, options);
  return { ...(await countPriceRaises(db, now, options)), rows };
}
