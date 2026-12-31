// 부분 마감 미리보기·마감 (DB, S-210, #707). 서버에서만 부른다. 권한·입점 승인은 부른 쪽이 먼저 확인한다.
// - previewPartialCloseInDb: 고른 시간과 겹치는 내 샵의 매물·시간대와 시간대에 전에 막아 둔 시간(slot_window_blocks)을 읽어
//   planPartialClose로 무엇을 마감하고 막고 남길지 계산한다. 읽기만 한다
// - partialCloseInDb: 한 트랜잭션에서 샵 줄을 잠그고(#698, 손님 홀딩·결제 확정과 차례로) 같은 계산을 다시 해서
//   한 시술 매물 마감(다른 곳 예약)·시간대 마감(closeWindow)·시간대 일부 막기(slot_window_blocks)를 한다
// 시작 시각이 지난 매물은 원장님이 이미 처리할 시간이라 넣지 않는다(시간표도 지난 칸을 잠근다).

import 'server-only';

import { and, eq, gt, inArray, isNull, lt, or } from 'drizzle-orm';

import type { getDb } from '@/db';
import { designers, slots, slotWindowBlocks, slotWindowMenus, slotWindows } from '@/db/schema';
import { fail, ok, type Result } from '@/lib/result';
import { closeWindow } from '@/server/slot-windows/store';
import { lockShopRow } from '@/server/slots/same-time';

import type { ShopScope } from '../../shop-scope';
import { closeSlotInDb } from '../slot-edit-store';

import {
  type ClosedListings,
  designersToClose,
  hasPartialCloseWork,
  type KeptListing,
  type ListingState,
  PARTIAL_CLOSE_MESSAGES,
  type PartialClosePlan,
  parsedRanges,
  partialCloseSchema,
  type PickedDesigner,
  planPartialClose,
  type WindowInnerSlot,
} from './partial-close';

type Db = Pick<ReturnType<typeof getDb>, 'select'>;
type Tx = Parameters<Parameters<ReturnType<typeof getDb>['transaction']>[0]>[0];

/**
 * 고른 디자이너의 지금 이름. 고른 순서대로 준다. 그 샵의 디자이너가 아닌 id가 하나라도 있으면 null(DESIGNER-11).
 * 부분 마감 줄(slot_window_blocks)에는 샵 칸이 없어서 DB가 다른 샵 디자이너를 막지 못한다
 */
async function readPickedDesigners(
  db: Db,
  shopId: string,
  designerIds: readonly string[],
): Promise<PickedDesigner[] | null> {
  if (designerIds.length === 0) return [];
  const rows = await db
    .select({ id: designers.id, name: designers.name })
    .from(designers)
    .where(and(eq(designers.shopId, shopId), inArray(designers.id, [...designerIds])));
  const byId = new Map(rows.map((row) => [row.id, row]));
  const picked = designerIds.flatMap((id) => byId.get(id) ?? []);
  return picked.length === designerIds.length ? picked : null;
}

/** 고른 시간·디자이너(input: { ranges: [{ startAt, endAt }], designers: 디자이너 id })로 부분 마감 미리보기를 만든다 */
export async function previewPartialCloseInDb(
  db: Db,
  scope: ShopScope,
  input: unknown,
  now: Date,
): Promise<Result<PartialClosePlan>> {
  const parsed = partialCloseSchema.safeParse(input);
  if (!parsed.success) return fail('INVALID_INPUT', PARTIAL_CLOSE_MESSAGES.INVALID_INPUT);
  const { ranges, designerIds } = parsedRanges(parsed.data);
  const { shopId } = scope;
  const toClose = designersToClose(scope, designerIds);
  const picked = toClose && (await readPickedDesigners(db, shopId, toClose));
  if (!picked) return fail('INVALID_INPUT', PARTIAL_CLOSE_MESSAGES.INVALID_INPUT);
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
        designerId: slots.designerId,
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
  const [menuRows, innerRows, blockRows] =
    windowIds.length === 0
      ? [[], [], []]
      : await Promise.all([
          db
            .select({
              windowId: slotWindowMenus.windowId,
              menuName: slotWindowMenus.menuName,
              designerId: slotWindowMenus.designerId,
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
              designerId: slots.designerId,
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
          db
            .select({
              windowId: slotWindowBlocks.windowId,
              designerId: slotWindowBlocks.designerId,
              start: slotWindowBlocks.startAt,
              end: slotWindowBlocks.endAt,
            })
            .from(slotWindowBlocks)
            .where(inArray(slotWindowBlocks.windowId, windowIds)),
        ]);

  const plan = planPartialClose({
    ranges,
    designers: picked,
    ownOnly: scope.role === 'designer',
    singles: singleRows.map(({ status, holdExpiresAt, ...row }) => ({
      ...row,
      state: stateOf({ status, holdExpiresAt }),
    })),
    windows: windowRows.map((window) => ({
      ...window,
      menus: menuRows
        .filter((menu) => menu.windowId === window.id)
        .map(({ menuName, designerId }) => ({ menuName, designerId })),
      inner: innerRows
        .filter((slot) => slot.windowId === window.id)
        .map((slot): WindowInnerSlot => ({
          id: slot.id,
          start: slot.start,
          end: slot.end,
          menuName: slot.menuName,
          designerName: slot.designerName,
          designerId: slot.designerId,
          state: slot.status === 'reserved' ? 'reserved' : 'holding',
        })),
      blocks: blockRows
        .filter((block) => block.windowId === window.id)
        .map(({ designerId, start, end }) => ({ designerId, start, end })),
    })),
  });
  return ok(plan);
}

/** 마감한 결과. 남긴 것은 화면에 안내한다 */
export type PartialCloseSaved = {
  closedSlots: number;
  closedWindows: number;
  blockedWindows: number;
  /** 위에서 센 매물. 화면이 확인 화면과 견주어 다르게 마감한 것을 알린다(SLOT-24) */
  closed: ClosedListings;
  keptReserved: KeptListing[];
  keptHolding: KeptListing[];
};

/**
 * 부분 마감을 저장한다. 샵 줄을 잠근 뒤 미리보기를 다시 계산하므로, 확인 창을 연 사이 손님이 결제를 시작한 매물은 남긴다.
 * 마감·막을 것이 없으면 NOTHING_TO_CLOSE. createdBy는 마감한 사람(profiles.id)이다
 */
export async function partialCloseInDb(
  db: Pick<ReturnType<typeof getDb>, 'transaction'>,
  scope: ShopScope,
  createdBy: string,
  input: unknown,
  now: Date,
): Promise<Result<PartialCloseSaved>> {
  const { shopId } = scope;
  return db.transaction(async (tx: Tx) => {
    await lockShopRow(tx, shopId);
    const preview = await previewPartialCloseInDb(tx, scope, input, now);
    if (!preview.ok) return preview;
    const plan = preview.data;
    if (!hasPartialCloseWork(plan)) {
      return fail('NOTHING_TO_CLOSE', PARTIAL_CLOSE_MESSAGES.NOTHING_TO_CLOSE);
    }

    const closedSlots: ClosedListings['closeSlots'] = [];
    for (const slot of plan.closeSlots) {
      // 샵 줄을 잠그고 다시 읽었으니 그대로 닫힌다. 그래도 닫히지 않으면(그사이 바뀜) 수에 넣지 않는다
      const closed = await closeSlotInDb(tx, scope, slot.id, 'other_channel', now);
      if (closed.ok) closedSlots.push(slot);
    }

    const keptHolding = [...plan.keptHolding];
    const closedWindows: ClosedListings['closeWindows'] = [];
    for (const window of plan.closeWindows) {
      const closed = await closeWindow(tx, {
        shopId,
        windowId: window.id,
        reason: 'other_channel',
        now,
      });
      if (!closed.ok) continue;
      closedWindows.push(window);
      // 시간대를 마감할 때 남긴 결제 중 칸(미리보기에 없던 칸만 더한다)
      for (const kept of closed.keptSlots) {
        if (keptHolding.some((slot) => slot.id === kept.slotId)) continue;
        keptHolding.push({
          id: kept.slotId,
          start: kept.startAt,
          end: kept.endAt,
          menuName: kept.menuName,
          designerName: null,
          windowId: window.id,
        });
      }
    }

    // 고른 디자이너와 지금 이름을 같이 남긴다(S-414, 연결 33). 모든 서비스를 막으면 둘 다 비운다
    const blockRows = plan.blockWindows.flatMap((window) =>
      window.designers.flatMap((designer) =>
        window.ranges.map((range) => ({
          windowId: window.windowId,
          designerName: designer?.name ?? null,
          designerId: designer?.id ?? null,
          startAt: range.start,
          endAt: range.end,
          createdBy,
        })),
      ),
    );
    if (blockRows.length > 0) await tx.insert(slotWindowBlocks).values(blockRows);

    return ok({
      closedSlots: closedSlots.length,
      closedWindows: closedWindows.length,
      blockedWindows: plan.blockWindows.length,
      closed: {
        closeSlots: closedSlots,
        closeWindows: closedWindows,
        blockWindows: plan.blockWindows,
      },
      keptReserved: plan.keptReserved,
      keptHolding: keptHolding.sort((a, b) => a.start.getTime() - b.start.getTime()),
    });
  });
}
