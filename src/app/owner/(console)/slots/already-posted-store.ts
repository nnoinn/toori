// 올리려는 매물·시간대가 이미 올라가 있는지 DB에서 본다 (SLOT-21). 서버에서만 부른다. 권한은 부른 쪽이 먼저 확인한다

import 'server-only';

import { and, eq, inArray, isNull } from 'drizzle-orm';
import { z } from 'zod';

import type { getDb } from '@/db';
import { slots, slotWindowMenus, slotWindows } from '@/db/schema';
import { canHandleDesigner, ownDesignerCondition } from '@/server/auth';

import type { ShopScope } from '../shop-scope';
import { type PostedWindow, windowsAlreadyPosted } from './already-posted';
import { BLOCKING_STATUSES, BLOCKING_WINDOW_STATUSES } from './slot-draft-store';

type Db = Pick<ReturnType<typeof getDb>, 'select'>;

const time = z.iso.datetime({ offset: true });
const slotSchema = z.object({ menuId: z.uuid(), startAt: time });
const windowsSchema = z.object({
  ranges: z.array(z.object({ startAt: time, endAt: time })).min(1),
  menus: z.array(z.object({ menuId: z.uuid() })).min(1),
});

/**
 * 같은 서비스·같은 시작 시각의 한 시술 매물이 이미 있는지(slots_same_menu_start_unique와 같은 기준).
 * 디자이너는 자기 매물만 본다. 모양이 틀린 입력이면 false이고, 저장 함수가 이유와 함께 막는다
 */
export async function isSlotPosted(db: Db, scope: ShopScope, input: unknown): Promise<boolean> {
  const parsed = slotSchema.safeParse(input);
  if (!parsed.success) return false;
  const rows = await db
    .select({ id: slots.id })
    .from(slots)
    .where(
      and(
        eq(slots.shopId, scope.shopId),
        eq(slots.menuId, parsed.data.menuId),
        eq(slots.startAt, new Date(parsed.data.startAt)),
        isNull(slots.windowId),
        inArray(slots.status, BLOCKING_STATUSES),
        ownDesignerCondition(scope, slots.designerId),
      ),
    )
    .limit(1);
  return rows.length > 0;
}

/**
 * 올리려는 시간대가 모두 같은 시간·같은 서비스로 이미 올라가 있는지. 디자이너는 자기 서비스만 든 시간대만 본다.
 * 모양이 틀린 입력이면 false이고, 공통 createSlotWindows가 이유와 함께 막는다
 */
export async function areWindowsPosted(db: Db, scope: ShopScope, input: unknown): Promise<boolean> {
  const parsed = windowsSchema.safeParse(input);
  if (!parsed.success) return false;
  const ranges = parsed.data.ranges.map((range) => ({
    start: new Date(range.startAt),
    end: new Date(range.endAt),
  }));

  const rows = await db
    .select({
      windowId: slotWindows.id,
      start: slotWindows.startAt,
      end: slotWindows.endAt,
      menuId: slotWindowMenus.menuId,
      designerId: slotWindowMenus.designerId,
    })
    .from(slotWindows)
    .innerJoin(slotWindowMenus, eq(slotWindowMenus.windowId, slotWindows.id))
    .where(
      and(
        eq(slotWindows.shopId, scope.shopId),
        inArray(slotWindows.status, BLOCKING_WINDOW_STATUSES),
        inArray(
          slotWindows.startAt,
          ranges.map((range) => range.start),
        ),
      ),
    );
  const posted: PostedWindow[] = [...Map.groupBy(rows, (row) => row.windowId).values()]
    .filter((menus) => menus.every((menu) => canHandleDesigner(scope, menu.designerId)))
    .map((menus) => ({
      start: menus[0].start,
      end: menus[0].end,
      menuIds: menus.map((menu) => menu.menuId),
    }));
  return windowsAlreadyPosted(
    { ranges, menuIds: parsed.data.menus.map((menu) => menu.menuId) },
    posted,
  );
}
