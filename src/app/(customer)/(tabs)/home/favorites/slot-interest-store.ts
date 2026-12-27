// 관심 매물(C-211) 저장·조회. 매물·시간대 상세의 [관심 매물], 카드 하트, 관심 화면 [매물 보기]가 같이 쓴다. 서버에서만 부른다.
// 표는 slot_interests(#616·#623). 한 줄은 한 시술 매물(slot_id)이나 시간대 매물(window_id) 하나다.
// 본인 고객 계정의 관심만 다룬다(X-102). customerId는 requireCustomer()·ensureCustomerPage()에서 받은 값을 넘긴다.
// 🟡 목록: 볼 수 없게 된 매물(승인되지 않은 샵, 그 샵 이력이 있는 고객의 신규 고객 전용)은 뺀다.
//   마감된 매물(예약됨·마감·취소·완료, 시작 지남)은 흐리게 아래 '마감된 매물' 칸으로 옮긴다(docs/stage3-spec.md C-211)

import 'server-only';

import { and, asc, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm';

import type { getDb } from '@/db';
import {
  menus,
  shopImages,
  shops,
  slotInterests,
  slots,
  slotWindowMenus,
  slotWindows,
} from '@/db/schema';
import { slotBadges } from '@/features/map/slot-list/badges';
import { shopImageUrl } from '@/features/map/slot-list/image-url';
import type { ListItem, SlotListItem, WindowListItem } from '@/features/map/slot-list/types';
import { getSlotStatus, type SlotStatus } from '@/features/slot-status/slot-status';
import { newCustomerOnlyVisible } from '@/server/customers';
import { categoryLabel } from '@/server/policy';
import { customerVisibleShop } from '@/server/shops/visibility';
import { sameTimeHeldSql } from '@/server/slots/same-time';
import { getSlotWindow } from '@/server/slot-windows';
import { designerNamesOf } from '@/server/slot-windows/view';

import { INTEREST_PAGE_SIZE } from './more-items';
import { interestIdsFrom, interestKey } from './slot-interest-rules';

type Db = Pick<ReturnType<typeof getDb>, 'select' | 'insert' | 'delete'>;

/** 관심 표시할 수 있는 매물: 승인 샵, 게시 전이 아님, 시간대 안에서 손님이 만든 매물이 아님(그 매물은 시간대 카드로만 보인다) */
function interestableSlot(slotId: string) {
  return and(
    eq(slots.id, slotId),
    customerVisibleShop(),
    isNull(slots.windowId),
    sql`not (${slots.status} = 'scheduled' and ${slots.publishAt} > now())`,
  );
}

/** 이 매물에 관심 표시했는지 */
export async function isSlotInterested(
  db: Db,
  customerId: string,
  slotId: string,
): Promise<boolean> {
  const [row] = await db
    .select({ id: slotInterests.id })
    .from(slotInterests)
    .where(and(eq(slotInterests.customerId, customerId), eq(slotInterests.slotId, slotId)))
    .limit(1);
  return row !== undefined;
}

/**
 * 내가 관심 표시한 매물·시간대 id 전부(카드 하트, C-211). 카드마다 묻지 않고 화면에 들어올 때 한 번 읽는다.
 * 지금 볼 수 있는지는 거르지 않는다(카드는 이미 볼 수 있는 매물만 그린다)
 */
export async function selectInterestIds(db: Db, customerId: string): Promise<InterestIds> {
  const rows = await db
    .select({ slotId: slotInterests.slotId, windowId: slotInterests.windowId })
    .from(slotInterests)
    .where(eq(slotInterests.customerId, customerId));
  return splitIds(rows);
}

type InterestIds = { slotIds: string[]; windowIds: string[] };

function splitIds(rows: { slotId: string | null; windowId: string | null }[]): InterestIds {
  return {
    slotIds: rows.flatMap((row) => (row.slotId ? [row.slotId] : [])),
    windowIds: rows.flatMap((row) => (row.windowId ? [row.windowId] : [])),
  };
}

/** 관심 표시. 이미 했으면 그대로 둔다. 관심 표시할 수 없는 매물이면 저장하지 않고 false */
export async function addSlotInterest(
  db: Db,
  customerId: string,
  slotId: string,
): Promise<boolean> {
  const [slot] = await db
    .select({ id: slots.id })
    .from(slots)
    .innerJoin(shops, eq(shops.id, slots.shopId))
    .where(interestableSlot(slotId))
    .limit(1);
  if (!slot) return false;
  await db.insert(slotInterests).values({ customerId, slotId }).onConflictDoNothing();
  return true;
}

/** 관심 풀기. 하지 않았으면 아무것도 하지 않는다 */
export async function removeSlotInterest(
  db: Db,
  customerId: string,
  slotId: string,
): Promise<void> {
  await db
    .delete(slotInterests)
    .where(and(eq(slotInterests.customerId, customerId), eq(slotInterests.slotId, slotId)));
}

/** 관심 표시할 수 있는 시간대: 승인 샵, 게시 전이 아님(가득 찼거나 끝난 시간대도 상세를 볼 수 있으면 표시할 수 있다) */
function interestableWindow(windowId: string) {
  return and(
    eq(slotWindows.id, windowId),
    customerVisibleShop(),
    sql`not (${slotWindows.status} = 'scheduled' and ${slotWindows.publishAt} > now())`,
  );
}

/** 이 시간대에 관심 표시했는지 */
export async function isWindowInterested(
  db: Db,
  customerId: string,
  windowId: string,
): Promise<boolean> {
  const [row] = await db
    .select({ id: slotInterests.id })
    .from(slotInterests)
    .where(and(eq(slotInterests.customerId, customerId), eq(slotInterests.windowId, windowId)))
    .limit(1);
  return row !== undefined;
}

/** 시간대 관심 표시. 이미 했으면 그대로 둔다. 관심 표시할 수 없는 시간대면 저장하지 않고 false */
export async function addWindowInterest(
  db: Db,
  customerId: string,
  windowId: string,
): Promise<boolean> {
  const [window] = await db
    .select({ id: slotWindows.id })
    .from(slotWindows)
    .innerJoin(shops, eq(shops.id, slotWindows.shopId))
    .where(interestableWindow(windowId))
    .limit(1);
  if (!window) return false;
  await db.insert(slotInterests).values({ customerId, windowId }).onConflictDoNothing();
  return true;
}

/** 시간대 관심 풀기. 하지 않았으면 아무것도 하지 않는다 */
export async function removeWindowInterest(
  db: Db,
  customerId: string,
  windowId: string,
): Promise<void> {
  await db
    .delete(slotInterests)
    .where(and(eq(slotInterests.customerId, customerId), eq(slotInterests.windowId, windowId)));
}

export type InterestedItems = {
  /** 지금 예약할 수 있는 매물(게시중, 시작 전)과 시간대(지금 시작할 수 있는 서비스가 있음) 전부. 시작 48시간 전부터 올라와서 많지 않다 */
  open: ListItem[];
  /** 마감된 매물(예약됨·마감·취소·완료, 시작 지남)과 시간대(가득 참·마감·끝남) 전부의 열쇠(interestKey). 흐리게 보여 준다 */
  closedKeys: string[];
  /** 그 앞 20개의 내용. 나머지는 [더 보기]가 물어서 받는다(selectInterestItems) */
  closed: ListItem[];
};

type ReadQuery = { customerId: string; now: Date };
/** 카드 내용과 지금 예약할 수 있는지 */
type Entry = { item: ListItem; open: boolean };

/** 샵 대표 이미지 하나(카드 사진) */
const mainImagePath = sql<
  string | null
>`(select ${shopImages.storagePath} from ${shopImages} where ${shopImages.shopId} = ${shops.id} and ${shopImages.kind} = 'main' order by ${shopImages.sortOrder} limit 1)`;

/**
 * 관심 매물 목록. 최근에 관심 표시한 순이고 매물과 시간대가 섞여 있다. 자르지 않는다(#1012 손-4).
 * 끝난 것(시작이 지난 매물, 끝난 시간대)은 늘 마감된 매물이라 순서만 읽고, 내용은 보여 줄 앞 20개만 읽는다
 */
export async function selectInterestedItems(db: Db, query: ReadQuery): Promise<InterestedItems> {
  const interests = await readInterests(db, query);
  const shownEnded = interests.filter((interest) => interest.ended).slice(0, INTEREST_PAGE_SIZE);
  const notEnded = interests.filter((interest) => !interest.ended);
  const entries = await readEntries(
    db,
    interestIdsFrom([...notEnded, ...shownEnded].map((interest) => interest.key)),
    query,
  );

  const open: ListItem[] = [];
  const closedKeys: string[] = [];
  for (const { key, ended } of interests) {
    const entry = entries.get(key);
    if (entry?.open) open.push(entry.item);
    else if (entry || ended) closedKeys.push(key);
  }
  const closed = closedKeys
    .slice(0, INTEREST_PAGE_SIZE)
    .flatMap((key) => entries.get(key)?.item ?? []);
  return { open, closedKeys, closed };
}

/**
 * [더 보기]가 물은 매물·시간대의 카드. 내가 관심 표시한 것만 준다(X-102). 볼 수 없게 된 것은 빠진다.
 * 순서는 화면이 정한다(closedKeys)
 */
export async function selectInterestItems(
  db: Db,
  query: ReadQuery,
  ids: InterestIds,
): Promise<ListItem[]> {
  const mine = await db
    .select({ slotId: slotInterests.slotId, windowId: slotInterests.windowId })
    .from(slotInterests)
    .where(
      and(
        eq(slotInterests.customerId, query.customerId),
        or(
          inArray(slotInterests.slotId, ids.slotIds),
          inArray(slotInterests.windowId, ids.windowIds),
        ),
      ),
    );
  const entries = await readEntries(db, splitIds(mine), query);
  return [...entries.values()].map((entry) => entry.item);
}

/** 내 관심 전부의 열쇠와 끝났는지. 최근에 표시한 순이고, 볼 수 없게 된 매물·시간대는 뺀다 */
async function readInterests(
  db: Db,
  { customerId, now }: ReadQuery,
): Promise<{ key: string; ended: boolean }[]> {
  const rows = await db
    .select({
      slotId: slotInterests.slotId,
      windowId: slotInterests.windowId,
      slotStartAt: slots.startAt,
      windowEndAt: slotWindows.endAt,
    })
    .from(slotInterests)
    .leftJoin(slots, eq(slots.id, slotInterests.slotId))
    .leftJoin(slotWindows, eq(slotWindows.id, slotInterests.windowId))
    .innerJoin(shops, eq(shops.id, sql`coalesce(${slots.shopId}, ${slotWindows.shopId})`))
    .where(
      and(
        eq(slotInterests.customerId, customerId),
        customerVisibleShop(),
        // 한 줄은 매물이나 시간대 하나다. 다른 쪽 조건은 칸이 비어 있어서 늘 참이다
        newCustomerOnlyVisible(customerId),
        newCustomerOnlyVisible(customerId, {
          shopId: slotWindows.shopId,
          newCustomerOnly: slotWindows.newCustomerOnly,
        }),
      ),
    )
    .orderBy(desc(slotInterests.createdAt), desc(slotInterests.id));
  const passed = (at: Date | null) => at !== null && at.getTime() <= now.getTime();
  return rows.flatMap((row) => {
    if (row.slotId) {
      return [
        { key: interestKey({ kind: 'slot', id: row.slotId }), ended: passed(row.slotStartAt) },
      ];
    }
    if (row.windowId) {
      return [
        { key: interestKey({ kind: 'window', id: row.windowId }), ended: passed(row.windowEndAt) },
      ];
    }
    return [];
  });
}

/** 매물·시간대의 카드. 열쇠(interestKey)로 찾는다. 볼 수 없는 것은 담지 않는다 */
async function readEntries(db: Db, ids: InterestIds, query: ReadQuery) {
  const [slotEntries, windowEntries] = await Promise.all([
    readSlotEntries(db, ids.slotIds, query),
    readWindowEntries(db, ids.windowIds, query),
  ]);
  return new Map<string, Entry>([...slotEntries, ...windowEntries]);
}

async function readSlotEntries(
  db: Db,
  slotIds: string[],
  query: ReadQuery,
): Promise<Map<string, Entry>> {
  const entries = new Map<string, Entry>();
  if (slotIds.length === 0) return entries;
  const rows = await db
    .select({
      slotId: slots.id,
      status: slots.status,
      publishAt: slots.publishAt,
      startAt: slots.startAt,
      menuName: slots.menuName,
      designerName: slots.designerName,
      listPrice: slots.listPrice,
      salePrice: slots.salePrice,
      discountRate: slots.discountRate,
      newCustomerOnly: slots.newCustomerOnly,
      holdCustomerId: slots.holdCustomerId,
      holdExpiresAt: slots.holdExpiresAt,
      sameTimeHeld: sql<boolean>`${sameTimeHeldSql(query.now, query.customerId)}`,
      shopId: shops.id,
      shopName: shops.name,
      category: shops.category,
      imagePath: mainImagePath,
    })
    .from(slots)
    .innerJoin(shops, eq(shops.id, slots.shopId))
    .where(
      and(
        inArray(slots.id, slotIds),
        customerVisibleShop(),
        newCustomerOnlyVisible(query.customerId),
      ),
    );
  for (const row of rows) {
    // DB의 check 제약이 6가지 상태만 허용한다
    const status = getSlotStatus({ ...row, status: row.status as SlotStatus }, query.now);
    // 게시 전 매물은 관심 표시할 수 없지만, 혹시 있으면 보이지 않는다
    if (status === 'scheduled') continue;
    const open = status === 'published';
    const item: SlotListItem = {
      kind: 'slot',
      slotId: row.slotId,
      shopId: row.shopId,
      shopName: row.shopName,
      category: categoryLabel(row.category),
      menuName: row.menuName,
      designerName: row.designerName,
      startAt: row.startAt.toISOString(),
      listPrice: row.listPrice,
      salePrice: row.salePrice,
      discountRate: row.discountRate,
      imageUrl: shopImageUrl(row.imagePath),
      distanceMeters: null,
      badges: open ? slotBadges(row, query.customerId, query.now) : [],
    };
    entries.set(interestKey({ kind: 'slot', id: row.slotId }), { item, open });
  }
  return entries;
}

/**
 * 관심 시간대 카드. 지금 시작할 수 있는 서비스가 있으면(시간대 상세 getSlotWindow, 강규민) 그 서비스로 카드를 만들고,
 * 없으면(가득 참·마감·끝남) 시간대의 모든 서비스로 마감된 카드를 만든다
 */
async function readWindowEntries(
  db: Db,
  windowIds: string[],
  query: ReadQuery,
): Promise<Map<string, Entry>> {
  const entries = new Map<string, Entry>();
  if (windowIds.length === 0) return entries;
  const rows = await db
    .select({
      windowId: slotWindows.id,
      status: slotWindows.status,
      publishAt: slotWindows.publishAt,
      startAt: slotWindows.startAt,
      endAt: slotWindows.endAt,
      newCustomerOnly: slotWindows.newCustomerOnly,
      shopId: shops.id,
      shopName: shops.name,
      category: shops.category,
      imagePath: mainImagePath,
    })
    .from(slotWindows)
    .innerJoin(shops, eq(shops.id, slotWindows.shopId))
    .where(
      and(
        inArray(slotWindows.id, windowIds),
        customerVisibleShop(),
        newCustomerOnlyVisible(query.customerId, {
          shopId: slotWindows.shopId,
          newCustomerOnly: slotWindows.newCustomerOnly,
        }),
      ),
    );
  if (rows.length === 0) return entries;
  const menuRows = await db
    .select({
      windowId: slotWindowMenus.windowId,
      name: slotWindowMenus.menuName,
      designerName: slotWindowMenus.designerName,
      discountRate: slotWindowMenus.discountRate,
      salePrice: slotWindowMenus.salePrice,
    })
    .from(slotWindowMenus)
    .innerJoin(menus, eq(menus.id, slotWindowMenus.menuId))
    .where(
      inArray(
        slotWindowMenus.windowId,
        rows.map((row) => row.windowId),
      ),
    )
    .orderBy(asc(menus.sortOrder), asc(slotWindowMenus.menuName));

  for (const row of rows) {
    // 게시 전 시간대는 관심 표시할 수 없지만, 혹시 있으면 보이지 않는다
    if (row.status === 'scheduled' && row.publishAt.getTime() > query.now.getTime()) continue;
    const detail =
      row.endAt.getTime() > query.now.getTime()
        ? await getSlotWindow(db, {
            windowId: row.windowId,
            customerId: query.customerId,
            now: query.now,
          })
        : null;
    const openMenus = (detail?.menus ?? []).filter((menu) => menu.starts.length > 0);
    const open = openMenus.length > 0;
    const shown = open
      ? openMenus.map(({ name, designerName, discountRate, salePrice }) => ({
          name,
          designerName,
          discountRate,
          salePrice,
        }))
      : menuRows.filter((menu) => menu.windowId === row.windowId);
    if (shown.length === 0) continue;
    const item: WindowListItem = {
      kind: 'window',
      windowId: row.windowId,
      shopId: row.shopId,
      shopName: row.shopName,
      category: categoryLabel(row.category),
      firstMenuName: shown[0].name,
      menuCount: shown.length,
      // 카드에 센 서비스의 디자이너 이름(S-110). 목록 카드(listSlotWindows)와 같은 규칙이다
      designerNames: designerNamesOf(shown),
      startAt: row.startAt.toISOString(),
      endAt: row.endAt.toISOString(),
      maxDiscountRate: Math.max(...shown.map((menu) => menu.discountRate)),
      minSalePrice: Math.min(...shown.map((menu) => menu.salePrice)),
      imageUrl: shopImageUrl(row.imagePath),
      distanceMeters: null,
    };
    entries.set(interestKey({ kind: 'window', id: row.windowId }), { item, open });
  }
  return entries;
}
