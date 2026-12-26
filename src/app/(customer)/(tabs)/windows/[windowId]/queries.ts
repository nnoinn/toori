// 시간대 상세에서 빠져 있는 시작 시각이 풀렸는지 보는 조회(#1012). 이 화면에서만 쓰는 서버 코드라 화면 폴더에 둔다.
// 시작 시각은 getSlotWindow(강규민)가 계산한다. 여기서는 그 계산과 같은 조건(occupyingSlot)으로 무엇이 시각을 막는지만 읽는다.
// DB를 받아서 테스트(withRollback)에서도 같은 조회를 쓸 수 있게 했다

import 'server-only';

import { and, asc, eq, exists, gt, isNull, lt, ne, or, sql } from 'drizzle-orm';

import type { getDb } from '@/db';
import { shops, slots, slotWindowMenus, slotWindows } from '@/db/schema';
import { occupyingSlot } from '@/server/slot-windows/conditions';
import { openWindowFor } from '@/server/slot-windows/store';

type DbReader = Pick<ReturnType<typeof getDb>, 'select'>;

/** 시간대의 시작 시각을 막고 있는 매물. paying: 다른 손님이 결제 중이라 막혔다(예약되지 않으면 풀린다) */
export type BlockingSlot = { slotId: string; paying: boolean };

/**
 * 이 시간대의 시작 시각을 지금 막고 있는 매물: 예약됨, 결제 중, 원장님 사정으로 취소돼 [다시 열기] 전(S-110 2-2).
 * 같은 묶음 디자이너의 것만 본다. 다른 디자이너의 매물은 이 화면의 시각을 막지 않는다. 볼 수 없는 시간대면 빈 목록
 */
export async function selectBlockingSlots(
  db: DbReader,
  query: {
    windowId: string;
    /** 로그인한 고객 계정. 이 고객이 결제 중인 매물은 다른 손님의 결제로 보지 않는다 */
    customerId: string | null;
    now: Date;
  },
): Promise<BlockingSlot[]> {
  const rows = await db
    .select({ slotId: slots.id, status: slots.status, holdCustomerId: slots.holdCustomerId })
    .from(slotWindows)
    .innerJoin(shops, eq(shops.id, slotWindows.shopId))
    .innerJoin(
      slots,
      and(
        eq(slots.shopId, slotWindows.shopId),
        lt(slots.startAt, slotWindows.endAt),
        gt(slots.endAt, slotWindows.startAt),
      ),
    )
    .where(
      and(
        eq(slotWindows.id, query.windowId),
        openWindowFor(query.customerId, query.now),
        occupyingSlot(query.now),
        exists(
          db
            .select({ one: sql`1` })
            .from(slotWindowMenus)
            .where(
              and(
                eq(slotWindowMenus.windowId, slotWindows.id),
                or(
                  isNull(slotWindowMenus.designerId),
                  isNull(slots.designerId),
                  ne(slotWindowMenus.designerId, slots.designerId),
                ),
              ),
            ),
        ),
      ),
    )
    .orderBy(asc(slots.id));
  return rows.map(({ slotId, status, holdCustomerId }) => ({
    slotId,
    paying:
      (status === 'scheduled' || status === 'published') &&
      (query.customerId === null || holdCustomerId !== query.customerId),
  }));
}
