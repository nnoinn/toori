// 디자이너 프로필 창의 '지금 올라온 매물'(C-312). 샵 프로필 '지금 매물'과 같은 조회를 그 디자이너로 좁혀 쓴다.
// 그래서 게시중·시작 20분 전 마감·홀딩(STATUS-05)과 신규 고객 전용 판별(C-306)이 목록과 같다.
// 숨긴 디자이너와 손님에게 보이지 않는 샵(승인 전·탈퇴)의 디자이너는 빈 목록이다.
import 'server-only';
import { and, eq, isNull } from 'drizzle-orm';

import { designers } from '@/db/schema';
import { listItemKey, type ListItem } from '@/features/map/slot-list/types';
import {
  selectPublicShopProfile,
  selectShopSlots,
} from '@/app/(customer)/(tabs)/shops/[shopId]/queries';
import type { DbReader } from '@/app/(customer)/(tabs)/slots/[slotId]/queries';

/** 창에 보여 주는 매물 수(🟡 C-312). 더 있으면 [샵 프로필에서 더 보기] */
export const DESIGNER_SLOT_LIMIT = 3;

export type DesignerSlots = {
  /** [샵 프로필에서 더 보기] 주소에 쓰는 샵. 빈 목록이면 null */
  shopId: string | null;
  /** 시작이 가까운 순서로 3개까지(한 시술 매물과 시간대를 섞는다) */
  items: ListItem[];
  /** 3개보다 더 있는지 */
  hasMore: boolean;
};

const EMPTY: DesignerSlots = { shopId: null, items: [], hasMore: false };

/**
 * 그 디자이너의 지금 올라온 매물. exceptKey(지금 보고 있는 매물·시간대, listItemKey 모양)는 뺀다.
 * customerId는 지금 로그인한 고객(없으면 비로그인처럼): 신규 고객 전용 매물은 그 샵 이력이 있으면 빠진다
 */
export async function selectDesignerSlots(
  db: DbReader,
  query: { designerId: string; customerId: string | null; now: Date; exceptKey: string | null },
): Promise<DesignerSlots> {
  const [designer] = await db
    .select({ shopId: designers.shopId })
    .from(designers)
    .where(and(eq(designers.id, query.designerId), isNull(designers.hiddenAt)))
    .limit(1);
  if (!designer) return EMPTY;
  const profile = await selectPublicShopProfile(db, { shopId: designer.shopId });
  if (!profile) return EMPTY;
  const page = await selectShopSlots(db, {
    profile,
    customerId: query.customerId,
    now: query.now,
    designerId: query.designerId,
  });
  const items = page.items.filter((item) => listItemKey(item) !== query.exceptKey);
  return {
    shopId: designer.shopId,
    items: items.slice(0, DESIGNER_SLOT_LIMIT),
    hasMore: items.length > DESIGNER_SLOT_LIMIT,
  };
}
