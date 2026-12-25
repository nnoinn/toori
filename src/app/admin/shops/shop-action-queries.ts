// 운영자 샵 상세의 '샵 작업 기록' 칸(S-415, MEMBER-19) 읽기. 서버에서만 부른다. 읽기만 한다.
// 기록(shop_actions)에는 이름을 적지 않아서, 한 사람과 대상의 이름은 지금 값을 읽어 붙인다.
// 할인율을 고친 시간대의 서비스 이름은 그 시간대에 올린 이름(slot_window_menus)이다

import 'server-only';

import { and, count, desc, eq, inArray } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

import type { getDb } from '@/db';
import {
  designers,
  menus,
  owners,
  reservations,
  shopActions,
  shopInvites,
  shopMembers,
  slots,
  slotWindowMenus,
  slotWindows,
} from '@/db/schema';

import { ADMIN_PAGE_SIZE, type PageResult, toPage } from '../lookup';
import {
  shopActionDetailText,
  shopActionTargetText,
  windowServiceText,
} from './shop-action-format';

type DbReader = Pick<ReturnType<typeof getDb>, 'select'>;

export type ShopActionRow = {
  id: string;
  createdAt: Date;
  actorName: string;
  /** 그 일을 할 때의 역할 */
  actorRole: string;
  action: string;
  targetType: string;
  targetId: string;
  /** 대상을 알아볼 이름. 샵 전체가 대상이면 null */
  targetText: string | null;
  detail: Record<string, unknown>;
  /** 요약 한 줄. 보여 줄 것이 없으면 null */
  detailText: string | null;
};

const inviteDesigners = alias(designers, 'invite_designers');
const memberOwners = alias(owners, 'member_owners');

/** 그 샵 시간대의 서비스 이름. 시간대 id → (메뉴 id → 이름) */
async function selectWindowServices(
  db: DbReader,
  shopId: string,
  windowIds: string[],
): Promise<Map<string, Map<string, string>>> {
  const services = new Map<string, Map<string, string>>();
  if (windowIds.length === 0) return services;
  const rows = await db
    .select({
      windowId: slotWindowMenus.windowId,
      menuId: slotWindowMenus.menuId,
      menuName: slotWindowMenus.menuName,
      designerName: slotWindowMenus.designerName,
    })
    .from(slotWindowMenus)
    .innerJoin(slotWindows, eq(slotWindows.id, slotWindowMenus.windowId))
    .where(and(eq(slotWindows.shopId, shopId), inArray(slotWindowMenus.windowId, windowIds)));
  for (const row of rows) {
    const names = services.get(row.windowId) ?? new Map<string, string>();
    services.set(row.windowId, names.set(row.menuId, windowServiceText(row)));
  }
  return services;
}

/** 한 샵의 작업 기록. 최근 것부터 한 쪽(20줄)씩 */
export async function selectShopActions(
  db: DbReader,
  shopId: string,
  requestedPage: number,
): Promise<PageResult<ShopActionRow>> {
  const t = shopActions;
  const inShop = eq(t.shopId, shopId);
  const [{ total }] = await db.select({ total: count() }).from(t).where(inShop);
  const { page, pageCount, offset } = toPage(total, requestedPage);
  const rows = await db
    .select({
      id: t.id,
      createdAt: t.createdAt,
      actorName: owners.name,
      actorRole: t.actorRole,
      action: t.action,
      targetType: t.targetType,
      targetId: t.targetId,
      detail: t.detail,
      slotMenuName: slots.menuName,
      slotStartAt: slots.startAt,
      windowStartAt: slotWindows.startAt,
      windowEndAt: slotWindows.endAt,
      reservationCode: reservations.code,
      menuName: menus.name,
      designerName: designers.name,
      inviteId: shopInvites.id,
      inviteDesignerName: inviteDesigners.name,
      memberName: memberOwners.name,
    })
    .from(t)
    .innerJoin(owners, eq(owners.id, t.actorOwnerId))
    .leftJoin(slots, and(eq(t.targetType, 'slot'), eq(slots.id, t.targetId)))
    .leftJoin(slotWindows, and(eq(t.targetType, 'slot_window'), eq(slotWindows.id, t.targetId)))
    .leftJoin(reservations, and(eq(t.targetType, 'reservation'), eq(reservations.id, t.targetId)))
    .leftJoin(menus, and(eq(t.targetType, 'menu'), eq(menus.id, t.targetId)))
    .leftJoin(designers, and(eq(t.targetType, 'designer'), eq(designers.id, t.targetId)))
    .leftJoin(shopInvites, and(eq(t.targetType, 'shop_invite'), eq(shopInvites.id, t.targetId)))
    .leftJoin(inviteDesigners, eq(inviteDesigners.id, shopInvites.designerId))
    .leftJoin(shopMembers, and(eq(t.targetType, 'shop_member'), eq(shopMembers.id, t.targetId)))
    .leftJoin(memberOwners, eq(memberOwners.id, shopMembers.ownerId))
    .where(inShop)
    .orderBy(desc(t.createdAt), desc(t.id))
    .limit(ADMIN_PAGE_SIZE)
    .offset(offset);
  const services = await selectWindowServices(db, shopId, [
    ...new Set(rows.flatMap((row) => (row.action === 'window.update' ? [row.targetId] : []))),
  ]);
  return {
    total,
    page,
    pageCount,
    rows: rows.map((row) => ({
      id: row.id,
      createdAt: row.createdAt,
      actorName: row.actorName,
      actorRole: row.actorRole,
      action: row.action,
      targetType: row.targetType,
      targetId: row.targetId,
      targetText: shopActionTargetText(row.targetType, row),
      detail: row.detail,
      detailText: shopActionDetailText(row.action, row.detail, services.get(row.targetId)),
    })),
  };
}
