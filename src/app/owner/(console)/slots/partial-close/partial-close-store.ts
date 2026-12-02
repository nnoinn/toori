// 부분 마감 미리보기 (DB, S-210). 서버에서만 부른다. 권한·입점 승인은 부른 쪽이 먼저 확인한다.
// 고른 시간과 겹치는 내 샵의 매물·시간대를 읽어 planPartialClose로 무엇을 마감하고 막고 남길지 계산한다. 읽기만 한다.
// 시작 시각이 지난 매물은 원장님이 이미 처리할 시간이라 넣지 않는다(시간표도 지난 칸을 잠근다).
// 시간대에 이미 막아 둔 시간(slot_window_blocks, 0029)은 PR 2에서 같이 본다(#707)

import 'server-only';

import { and, eq, gt, inArray, isNull, lt, or } from 'drizzle-orm';

import type { getDb } from '@/db';
import { slots, slotWindowMenus, slotWindows } from '@/db/schema';
import { fail, ok, type Result } from '@/lib/result';

import {
  type ListingState,
  PARTIAL_CLOSE_MESSAGES,
  type PartialClosePlan,
  parsedRanges,
  partialCloseSchema,
  planPartialClose,
  type WindowInnerSlot,
} from './partial-close';

type Db = Pick<ReturnType<typeof getDb>, 'select'>;

/** 고른 시간·디자이너(input: { ranges: [{ startAt, endAt }], designers })로 부분 마감 미리보기를 만든다 */
export async function previewPartialCloseInDb(
  db: Db,
  shopId: string,
  input: unknown,
  now: Date,
): Promise<Result<PartialClosePlan>> {
  const parsed = partialCloseSchema.safeParse(input);
  if (!parsed.success) return fail('INVALID_INPUT', PARTIAL_CLOSE_MESSAGES.INVALID_INPUT);
  const { ranges, designers } = parsedRanges(parsed.data);
  const from = ranges[0].start;
  const to = ranges.at(-1)!.end;

  const overlapsChosen = (table: typeof slots | typeof slotWindows) =>
    and(lt(table.startAt, to), gt(table.endAt, from));
  const stateOf = (row: { status: string; holdExpiresAt: Date | null }): ListingState =>
    row.status === 'reserved'
      ? 'reserved'
      : row.holdExpiresAt && row.holdExpiresAt.getTime() > now.getTime()
        ? 'holding'
        : 'sellable';

  const [singleRows, windowRows] = await Promise.all([
    db
      .select({
        id: slots.id,
        start: slots.startAt,
        end: slots.endAt,
        menuName: slots.menuName,
        designerName: slots.designerName,
        status: slots.status,
        holdExpiresAt: slots.holdExpiresAt,
      })
      .from(slots)
      .where(
        and(
          eq(slots.shopId, shopId),
          isNull(slots.windowId),
          inArray(slots.status, ['scheduled', 'published', 'reserved']),
          gt(slots.startAt, now),
          overlapsChosen(slots),
        ),
      ),
    db
      .select({ id: slotWindows.id, start: slotWindows.startAt, end: slotWindows.endAt })
      .from(slotWindows)
      .where(
        and(
          eq(slotWindows.shopId, shopId),
          inArray(slotWindows.status, ['scheduled', 'published']),
          gt(slotWindows.endAt, now),
          overlapsChosen(slotWindows),
        ),
      ),
  ]);

  const windowIds = windowRows.map((row) => row.id);
  const [menuRows, innerRows] =
    windowIds.length === 0
      ? [[], []]
      : await Promise.all([
          db
            .select({
              windowId: slotWindowMenus.windowId,
              menuName: slotWindowMenus.menuName,
              designerName: slotWindowMenus.designerName,
            })
            .from(slotWindowMenus)
            .where(inArray(slotWindowMenus.windowId, windowIds)),
          db
            .select({
              windowId: slots.windowId,
              id: slots.id,
              start: slots.startAt,
              end: slots.endAt,
              menuName: slots.menuName,
              designerName: slots.designerName,
              status: slots.status,
              holdExpiresAt: slots.holdExpiresAt,
            })
            .from(slots)
            .where(
              and(
                inArray(slots.windowId, windowIds),
                gt(slots.startAt, now),
                or(
                  eq(slots.status, 'reserved'),
                  and(eq(slots.status, 'published'), gt(slots.holdExpiresAt, now)),
                ),
              ),
            ),
        ]);

  const plan = planPartialClose({
    ranges,
    designers,
    singles: singleRows.map(({ status, holdExpiresAt, ...row }) => ({
      ...row,
      state: stateOf({ status, holdExpiresAt }),
    })),
    windows: windowRows.map((window) => ({
      ...window,
      menus: menuRows
        .filter((menu) => menu.windowId === window.id)
        .map(({ menuName, designerName }) => ({ menuName, designerName })),
      inner: innerRows
        .filter((slot) => slot.windowId === window.id)
        .map((slot): WindowInnerSlot => ({
          id: slot.id,
          start: slot.start,
          end: slot.end,
          menuName: slot.menuName,
          designerName: slot.designerName,
          state: slot.status === 'reserved' ? 'reserved' : 'holding',
        })),
    })),
  });
  return ok(plan);
}
