// 샵 알림을 받는 사람 고르기 (S-415, 연결 35, #794). 서버에서만 부른다.
// 매물·예약 알림은 그 매물 디자이너의 계정, 원장님, 매니저가 받는다. 보낼 때마다 다시 읽어서 내보낸 계정에는 바로 가지 않는다

import 'server-only';

import { and, eq, inArray, isNotNull, isNull, ne, or, sql } from 'drizzle-orm';

import type { getDb } from '@/db';
import { owners, shopMembers, shops, slotWindowMenus } from '@/db/schema';

type DbReader = Pick<ReturnType<typeof getDb>, 'select'>;

/** 알림을 받을 샵과, 매물의 디자이너. '정하지 않음' 매물이나 샵 전체 알림이면 빈 목록(원장님·매니저만 받는다) */
export type ShopAlertTarget = {
  shopId: string;
  designerIds: readonly string[];
  /** 그 일을 한 사람(원장님 쪽 계정 id). 자기가 한 일이라 보내지 않는다 */
  exceptOwnerId?: string;
};

export type ShopRecipient = {
  userId: string;
  /** 그 샵의 원장님인지. 아니면 서브관리자(디자이너·매니저)라 정산·패널티 이야기를 빼고 보낸다 */
  isOwner: boolean;
};

/**
 * 받는 사람. 계정마다 한 줄이다(끝나지 않은 연결은 한 계정에 하나라, 디자이너이면서 매니저여도 한 번).
 * 원장님은 샵의 원장님 계정 그대로이고, 서브관리자는 끝나지 않은 연결 중 매니저이거나 그 매물의 디자이너인 계정이다
 */
export async function readShopRecipients(
  db: DbReader,
  { shopId, designerIds, exceptOwnerId }: ShopAlertTarget,
): Promise<ShopRecipient[]> {
  const staff = db
    .select({ ownerId: shopMembers.ownerId })
    .from(shopMembers)
    .where(
      and(
        eq(shopMembers.shopId, shopId),
        eq(shopMembers.role, 'staff'),
        isNull(shopMembers.endedAt),
        or(
          eq(shopMembers.isManager, true),
          designerIds.length > 0 ? inArray(shopMembers.designerId, [...designerIds]) : undefined,
        ),
      ),
    );
  return db
    .select({
      userId: owners.userId,
      isOwner: sql<boolean>`${owners.id} = ${shops.ownerId}`,
    })
    .from(shops)
    .innerJoin(
      owners,
      or(eq(owners.id, shops.ownerId), and(inArray(owners.id, staff), isNull(owners.withdrawnAt))),
    )
    .where(and(eq(shops.id, shopId), exceptOwnerId ? ne(owners.id, exceptOwnerId) : undefined));
}

/** 시간대 매물에 든 서비스의 디자이너들(겹치면 한 번). 시간대 전체 알림은 이 디자이너 모두에게 간다 */
export async function readWindowDesignerIds(db: DbReader, windowId: string): Promise<string[]> {
  const rows = await db
    .select({ designerId: slotWindowMenus.designerId })
    .from(slotWindowMenus)
    .where(and(eq(slotWindowMenus.windowId, windowId), isNotNull(slotWindowMenus.designerId)));
  return [...new Set(rows.flatMap((row) => (row.designerId ? [row.designerId] : [])))];
}
