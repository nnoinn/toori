// 관심 매물(C-211) 저장·조회. 매물·시간대 상세의 [관심 매물], 카드 하트, 관심 화면 [매물 보기]가 같이 쓴다. 서버에서만 부른다.
// 표는 slot_interests(#616·#623). 한 줄은 한 시술 매물(slot_id)이나 시간대 매물(window_id) 하나다.
// 본인 고객 계정의 관심만 다룬다(X-102). customerId는 requireCustomer()·ensureCustomerPage()에서 받은 값을 넘긴다.
// 🟡 목록: 볼 수 없게 된 매물(승인되지 않은 샵, 그 샵 이력이 있는 고객의 신규 고객 전용)은 뺀다.
//   마감된 매물(예약됨·마감·취소·완료, 시작 지남)은 흐리게 아래 '마감된 매물' 칸으로 옮긴다(docs/stage3-spec.md C-211)

import 'server-only';

import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';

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
import { slotBadges, windowBadges } from '@/features/map/slot-list/badges';
import { shopImageUrl } from '@/features/map/slot-list/image-url';
import type { ListItem, SlotListItem, WindowListItem } from '@/features/map/slot-list/types';
import { getSlotStatus, type SlotStatus } from '@/features/slot-status/slot-status';
import { newCustomerOnlyVisible } from '@/server/customers';
import { categoryLabel } from '@/server/policy';
import { customerVisibleShop } from '@/server/shops/visibility';
import { sameTimeHeldSql } from '@/server/slots/same-time';
import { getSlotWindow } from '@/server/slot-windows';
import { designerNamesOf } from '@/server/slot-windows/view';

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
export async function selectInterestIds(
  db: Db,
  customerId: string,
): Promise<{ slotIds: string[]; windowIds: string[] }> {
  const rows = await db
    .select({ slotId: slotInterests.slotId, windowId: slotInterests.windowId })
    .from(slotInterests)
    .where(eq(slotInterests.customerId, customerId));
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

/** 관심 화면 [매물 보기]에 한 번에 보여 주는 수 상한(최근 관심 표시 순, 매물·시간대를 합쳐서) */
export const INTEREST_SLOT_LIMIT = 50;

export type InterestedItems = {
  /** 지금 예약할 수 있는 매물(게시중, 시작 전)과 시간대(지금 시작할 수 있는 서비스가 있음) */
  open: ListItem[];
  /** 마감된 매물(예약됨·마감·취소·완료, 시작 지남)과 시간대(가득 참·마감·끝남). 흐리게 보여 준다 */
  closed: ListItem[];
};

type ReadQuery = { customerId: string; now: Date };
type Entry = { item: ListItem; open: boolean };

/** 샵 대표 이미지 하나(카드 사진) */
const mainImagePath = sql<
  string | null
>`(select ${shopImages.storagePath} from ${shopImages} where ${shopImages.shopId} = ${shops.id} and ${shopImages.kind} = 'main' order by ${shopImages.sortOrder} limit 1)`;

/** 관심 매물 목록. 최근에 관심 표시한 순이고 매물과 시간대가 섞여 있다 */
export async function selectInterestedItems(db: Db, query: ReadQuery): Promise<InterestedItems> {
  const interests = await db
    .select({ slotId: slotInterests.slotId, windowId: slotInterests.windowId })
    .from(slotInterests)
    .where(eq(slotInterests.customerId, query.customerId))
    .orderBy(desc(slotInterests.createdAt), desc(slotInterests.id))
    .limit(INTEREST_SLOT_LIMIT);
  const slotIds = interests.flatMap((row) => (row.slotId ? [row.slotId] : []));
  const windowIds = interests.flatMap((row) => (row.windowId ? [row.windowId] : []));
  const [slotEntries, windowEntries] = await Promise.all([
    readSlotEntries(db, slotIds, query),
    readWindowEntries(db, windowIds, query),
  ]);

  const result: InterestedItems = { open: [], closed: [] };
  for (const row of interests) {
    // 볼 수 없게 된 매물·시간대는 모음에 없어서 빠진다
    const entry = row.slotId
      ? slotEntries.get(row.slotId)
      : row.windowId
        ? windowEntries.get(row.windowId)
        : undefined;
    if (entry) (entry.open ? result.open : result.closed).push(entry.item);
  }
  return result;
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
    entries.set(row.slotId, { item, open });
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
    const earliestStartAt = open
      ? new Date(Math.min(...openMenus.map((menu) => new Date(menu.starts[0].startAt).getTime())))
      : row.startAt;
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
      badges: open
        ? windowBadges({ earliestStartAt, newCustomerOnly: row.newCustomerOnly }, query.now)
        : [],
    };
    entries.set(row.windowId, { item, open });
  }
  return entries;
}
