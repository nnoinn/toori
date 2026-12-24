// 디자이너로 거를 때(C-312 샵 프로필 칩·디자이너 프로필 창) 시간대를 고르는 곳.
// 목록 조회(queries.ts)에는 한 줄만 더하고 거르는 일은 여기서 한다(정렬·가격·검색 PR과 덜 부딪치게).
import 'server-only';
import { and, eq, inArray } from 'drizzle-orm';

import type { getDb } from '@/db';
import { slotWindowMenus } from '@/db/schema';

type DbReader = Pick<ReturnType<typeof getDb>, 'select'>;

/**
 * 그 디자이너의 서비스가 든 시간대만 남긴다(순서는 그대로). 디자이너를 고르지 않았으면 그대로 돌려준다.
 * 한 시술 매물은 조회 조건(slots.designer_id)으로 거른다
 */
export async function keepDesignerWindows<T extends { windowId: string }>(
  db: DbReader,
  windows: T[],
  designerId: string | null | undefined,
): Promise<T[]> {
  if (!designerId || windows.length === 0) return windows;
  const rows = await db
    .select({ windowId: slotWindowMenus.windowId })
    .from(slotWindowMenus)
    .where(
      and(
        eq(slotWindowMenus.designerId, designerId),
        inArray(
          slotWindowMenus.windowId,
          windows.map((window) => window.windowId),
        ),
      ),
    );
  const kept = new Set(rows.map((row) => row.windowId));
  return windows.filter((window) => kept.has(window.windowId));
}
