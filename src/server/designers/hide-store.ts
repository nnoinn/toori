// 디자이너 숨기기·다시 보이게 (S-414, 연결 33, #794). 서버에서만 부른다.
// 설정 > 디자이너의 서버 함수(settings/designers/actions.ts)가 권한을 확인한 뒤 부르고, 내보내기(S-415, 연결 34)도 이 함수를 쓴다.
// - 숨기기: 디자이너를 숨기고 그 디자이너의 메뉴도 같이 숨긴다. 사진 경로를 비우고 돌려준다(부른 쪽이 Storage에서 지운다)
// - 판매 전 매물: [모두 마감](close)이면 사유 'designer_hidden'으로 마감하고, [그대로 두기](keep)면 건드리지 않는다.
//   다른 디자이너의 서비스가 같이 든 시간대는 부분 마감(S-210)과 같은 규칙으로 이 디자이너의 서비스만 빼고 나머지는 그대로 판다
// - 예약된 매물과 지난 기록에는 이름이 그대로 남는다
// - 연결된 계정의 연결은 여기서 끝내지 않는다. 부르는 쪽이 같은 트랜잭션에서 끝낸다(members/end-store.ts)

import 'server-only';

import { and, eq, gt, inArray, isNotNull, isNull, max, not, or, type SQL, sql } from 'drizzle-orm';

import {
  type PartialClosePlan,
  planPartialClose,
} from '@/app/owner/(console)/slots/partial-close/partial-close';
import type { getDb } from '@/db';
import {
  designers,
  menus,
  slots,
  slotWindowBlocks,
  slotWindowMenus,
  slotWindows,
} from '@/db/schema';
import { slotIsOnHold, slotStatusIs } from '@/features/slot-status/slot-status-sql';
import { violatedConstraint } from '@/lib/db-error';
import { fail, ok, type Result, type ResultError } from '@/lib/result';
import { closeWindow } from '@/server/slot-windows/store';
import { lockShopRow } from '@/server/slots/same-time';

import { DESIGNER_HIDE_ERRORS, type DesignerHideCounts, type HideListings } from './hide';

type Db = ReturnType<typeof getDb>;
type DbReader = Pick<Db, 'select'>;
type DbWriter = Pick<Db, 'select' | 'insert' | 'update' | 'execute'>;

/** 한 샵에서 보이는 디자이너끼리 이름이 겹칠 때 DB가 내는 제약 이름(0035) */
const NAME_UNIQUE = 'designers_shop_id_name_visible_unique';

type Target = { shopId: string; designerId: string };

/** 이 디자이너의 판매 전 한 시술 매물(시작 전 게시예정·게시중). 시간대 안 칸은 시간대를 마감할 때 본다 */
function unsoldSlots({ shopId, designerId }: Target, now: Date): SQL {
  return and(
    eq(slots.shopId, shopId),
    eq(slots.designerId, designerId),
    isNull(slots.windowId),
    or(slotStatusIs('scheduled', now), slotStatusIs('published', now)),
  )!;
}

/**
 * 이 디자이너의 서비스가 든, 끝나지 않은 시간대 가운데 무엇을 마감하고 무엇에서 서비스만 뺄지 정한다.
 * 부분 마감에서 이 디자이너와 시간대 전체 시간을 고른 것과 같다(planPartialClose). 남는 서비스가 없으면 시간대를 마감하고,
 * 있으면 이 디자이너의 시간을 처음부터 끝까지 막는다. 디자이너를 정하지 않은 서비스는 부분 마감처럼 같이 막힌다
 */
async function planWindows(
  db: DbReader,
  { shopId, designerId }: Target,
  name: string,
  now: Date,
): Promise<Pick<PartialClosePlan, 'closeWindows' | 'blockWindows'>> {
  const mine = db
    .select({ windowId: slotWindowMenus.windowId })
    .from(slotWindowMenus)
    .where(eq(slotWindowMenus.designerId, designerId));
  const windows = await db
    .select({ id: slotWindows.id, start: slotWindows.startAt, end: slotWindows.endAt })
    .from(slotWindows)
    .where(
      and(
        eq(slotWindows.shopId, shopId),
        inArray(slotWindows.status, ['scheduled', 'published']),
        gt(slotWindows.endAt, now),
        inArray(slotWindows.id, mine),
      ),
    );
  if (windows.length === 0) return { closeWindows: [], blockWindows: [] };

  const ids = windows.map((window) => window.id);
  const menuRows = await db
    .select({
      windowId: slotWindowMenus.windowId,
      menuName: slotWindowMenus.menuName,
      designerId: slotWindowMenus.designerId,
    })
    .from(slotWindowMenus)
    .where(inArray(slotWindowMenus.windowId, ids));
  const blockRows = await db
    .select({
      windowId: slotWindowBlocks.windowId,
      designerId: slotWindowBlocks.designerId,
      start: slotWindowBlocks.startAt,
      end: slotWindowBlocks.endAt,
    })
    .from(slotWindowBlocks)
    .where(inArray(slotWindowBlocks.windowId, ids));

  return planPartialClose({
    ranges: windows.map(({ start, end }) => ({ start, end })),
    designers: [{ id: designerId, name }],
    singles: [],
    windows: windows.map((window) => ({
      ...window,
      menus: menuRows.filter((menu) => menu.windowId === window.id),
      inner: [],
      blocks: blockRows.filter((block) => block.windowId === window.id),
    })),
  });
}

/** 그 샵의 보이는 디자이너. 숨긴 디자이너·다른 샵 디자이너면 null */
function visibleDesigner({ shopId, designerId }: Target): SQL {
  return and(
    eq(designers.shopId, shopId),
    eq(designers.id, designerId),
    isNull(designers.hiddenAt),
  )!;
}

/** 손님이 결제 중이라 남는 한 시술 매물 수와, 그대로 남는 앞으로의 예약 수 */
async function readKept(
  db: DbReader,
  target: Target,
  now: Date,
): Promise<Pick<DesignerHideCounts, 'holdingSlots' | 'reserved'>> {
  const [holding] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(slots)
    .where(and(unsoldSlots(target, now), slotIsOnHold(now)));
  const [reserved] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(slots)
    .where(
      and(
        eq(slots.shopId, target.shopId),
        eq(slots.designerId, target.designerId),
        eq(slots.status, 'reserved'),
        gt(slots.startAt, now),
      ),
    );
  return { holdingSlots: holding.n, reserved: reserved.n };
}

/**
 * 숨기기 전에 보여 줄 수: 같이 숨길 메뉴, [모두 마감]을 고르면 마감할 매물·시간대, 남는 것.
 * 판매 전 매물이 있는지(고르는 창을 보여 줄지)도 이것으로 정한다(hasUnsoldListings). 숨긴 디자이너·다른 샵이면 DESIGNER_NOT_FOUND
 */
export async function previewHideInDb(
  db: DbReader,
  target: Target,
  now: Date,
): Promise<Result<DesignerHideCounts>> {
  const [designer] = await db
    .select({ name: designers.name })
    .from(designers)
    .where(visibleDesigner(target));
  if (!designer) return fail('DESIGNER_NOT_FOUND', DESIGNER_HIDE_ERRORS.NOT_FOUND);

  const [menuCount] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(menus)
    .where(visibleMenusOf(target));
  const [slotCount] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(slots)
    .where(and(unsoldSlots(target, now), not(slotIsOnHold(now))));
  const plan = await planWindows(db, target, designer.name, now);
  return ok({
    menus: menuCount.n,
    closedSlots: slotCount.n,
    closedWindows: plan.closeWindows.length,
    trimmedWindows: plan.blockWindows.length,
    ...(await readKept(db, target, now)),
  });
}

function visibleMenusOf({ shopId, designerId }: Target): SQL {
  return and(eq(menus.shopId, shopId), eq(menus.designerId, designerId), isNull(menus.hiddenAt))!;
}

/**
 * 디자이너를 숨긴다. 트랜잭션 안에서 부른다. 샵 줄을 먼저 잠가서 홀딩·결제 확정·부분 마감·메뉴 저장과 차례로 돈다.
 * 확인 창을 연 사이 손님이 결제를 시작한 매물은 남기고, 실제로 한 일의 수를 돌려준다.
 * 지울 사진이 있으면 그 경로(photoPath)를 준다. 트랜잭션이 끝난 뒤 부른 쪽이 Storage에서 지운다.
 * hiddenBy는 숨긴 원장님이나 매니저(profiles.id)이다(시간대에서 뺀 기록 slot_window_blocks에 남는다)
 */
export async function hideDesignerInDb(
  tx: DbWriter,
  input: Target & { listings: HideListings; hiddenBy: string; now: Date },
): Promise<Result<DesignerHideCounts & { photoPath: string | null }>> {
  const { shopId, designerId, now } = input;
  await lockShopRow(tx, shopId);
  const [designer] = await tx
    .select({ name: designers.name, photoPath: designers.photoPath })
    .from(designers)
    .where(visibleDesigner(input))
    .for('update');
  if (!designer) return fail('DESIGNER_NOT_FOUND', DESIGNER_HIDE_ERRORS.NOT_FOUND);

  await tx
    .update(designers)
    .set({ hiddenAt: now, photoPath: null })
    .where(and(eq(designers.shopId, shopId), eq(designers.id, designerId)));
  const hiddenMenus = await tx
    .update(menus)
    .set({ hiddenAt: now })
    .where(visibleMenusOf(input))
    .returning({ id: menus.id });

  const closed =
    input.listings === 'close'
      ? await closeListings(tx, input, designer.name)
      : { closedSlots: 0, closedWindows: 0, trimmedWindows: 0 };
  return ok({
    menus: hiddenMenus.length,
    ...closed,
    ...(await readKept(tx, input, now)),
    photoPath: designer.photoPath,
  });
}

/** [모두 마감]: 판매 전 매물을 마감하고, 다른 디자이너의 서비스가 같이 든 시간대에서는 이 디자이너의 시간만 막는다 */
async function closeListings(
  tx: DbWriter,
  input: Target & { hiddenBy: string; now: Date },
  name: string,
): Promise<Pick<DesignerHideCounts, 'closedSlots' | 'closedWindows' | 'trimmedWindows'>> {
  const { shopId, designerId, hiddenBy, now } = input;
  const closedSlots = await tx
    .update(slots)
    .set({ status: 'closed', closeReason: 'designer_hidden', closedAt: now })
    .where(and(unsoldSlots(input, now), not(slotIsOnHold(now))))
    .returning({ id: slots.id });

  const plan = await planWindows(tx, input, name, now);
  let closedWindows = 0;
  for (const window of plan.closeWindows) {
    // 손님이 결제 중인 칸은 남는다. 결제하면 예약이 되고, 하지 않으면 닫힌다(closeWindow)
    const closed = await closeWindow(tx, {
      shopId,
      windowId: window.id,
      reason: 'designer_hidden',
      now,
    });
    if (closed.ok) closedWindows += 1;
  }
  const blocks = plan.blockWindows.map((window) => ({
    windowId: window.windowId,
    designerName: name,
    designerId,
    startAt: window.start,
    endAt: window.end,
    createdBy: hiddenBy,
  }));
  if (blocks.length > 0) await tx.insert(slotWindowBlocks).values(blocks);
  return { closedSlots: closedSlots.length, closedWindows, trimmedWindows: blocks.length };
}

/**
 * 숨긴 디자이너를 다시 보이게 한다. 보이는 목록 맨 뒤로 온다. 메뉴는 숨긴 채 두고(원장님이 하나씩 다시 켠다),
 * 마감한 매물도 다시 열지 않는다. 숨긴 디자이너가 아니거나 다른 샵이면 DESIGNER_NOT_FOUND.
 * 그사이 같은 이름의 디자이너를 더했으면 DB가 막아 오류가 난다(showDesignerFailure로 NAME_TAKEN으로 바꾼다). 트랜잭션 안에서 부른다
 */
export async function showDesignerInDb(
  tx: DbWriter,
  { shopId, designerId }: Target,
): Promise<Result<null>> {
  await lockShopRow(tx, shopId);
  const [last] = await tx
    .select({ sortOrder: max(designers.sortOrder) })
    .from(designers)
    .where(eq(designers.shopId, shopId));
  const shown = await tx
    .update(designers)
    .set({ hiddenAt: null, sortOrder: (last?.sortOrder ?? -1) + 1 })
    .where(
      and(
        eq(designers.shopId, shopId),
        eq(designers.id, designerId),
        isNotNull(designers.hiddenAt),
      ),
    )
    .returning({ id: designers.id });
  return shown.length > 0 ? ok(null) : fail('DESIGNER_NOT_FOUND', DESIGNER_HIDE_ERRORS.NOT_FOUND);
}

/** 다시 보이게 하다 난 오류 처리. 이름이 겹치면 NAME_TAKEN으로 답하고, 다른 오류는 그대로 다시 던진다. 트랜잭션 밖에서 잡는다 */
export function showDesignerFailure(error: unknown): ResultError {
  if (violatedConstraint(error) === NAME_UNIQUE) {
    return { code: 'NAME_TAKEN', message: DESIGNER_HIDE_ERRORS.NAME_TAKEN };
  }
  throw error;
}
