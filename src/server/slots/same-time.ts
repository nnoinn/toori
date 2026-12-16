// 같은 시간 매물 연동 (S-110, 연결 21, #615 11/29·11/30 nnoinn 승인). 서버에서만 부른다.
// "같은 묶음"(한 사람의 시간): 같은 샵이고 시간이 겹치고, 디자이너(designer_id, S-414)가 같거나 둘 중 하나라도 비어 있다
// ('정하지 않음'은 모두와 묶인다). 이름이 같아도 디자이너가 다르면 다른 사람이고, 이름을 바꿔도 같은 디자이너면 같은 사람이다.
// - 홀딩: 같은 묶음에 결제 중이거나 예약된 매물이 있으면 막는다(sameTimeConflict, 부른 쪽이 샵 줄을 잠근 뒤)
// - 결제 확정: 같은 묶음에 예약이 있으면 확정하지 않고(자동 취소), 확정하면 나머지 판매 전 한 시술 매물을 마감한다(closeSameTimeSlots, 사유 same_time_booked)
// - 예약 취소: 손님 취소·합의 후 취소·운영자 취소·무효는 같이 마감된 매물을 저절로 다시 연다(reopenSameTimeSlots).
//   원장님 사정 취소는 저절로 열지 않고, 원장님이 [다시 열기]를 누를 때 연다(readSameTimeReopen, reopenSameTimeAfterOwnerFault).
//   그때까지 취소한 매물의 시간은 같은 묶음 디자이너의 시간대에서도 막아 둔다(slot-windows의 occupyingSlot, S-110 2-2)
// DB 마지막 안전장치는 트리거 slots_same_time_reserved(0028, 비교는 0039부터 designer_id)다.

import 'server-only';

import { and, eq, gt, inArray, isNull, lt, ne, or, type SQL, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

import type { getDb } from '@/db';
import { designers, reservations, shops, slots, slotWindowMenus, slotWindows } from '@/db/schema';

type Db = ReturnType<typeof getDb>;
type DbReader = Pick<Db, 'select'>;
type DbWriter = Pick<Db, 'select' | 'update' | 'execute'>;

/** 같은 묶음을 정하는 매물 값 */
export type SameTimeKey = {
  shopId: string;
  startAt: Date;
  endAt: Date;
  /** 디자이너(S-414). 비어 있으면 '정하지 않음' */
  designerId: string | null;
};

type SlotsTable = typeof slots;

/** 매물 표(별칭 포함)의 줄이 key 매물과 같은 묶음인지. 자기 자신은 부른 쪽이 뺀다 */
export function sameTimeGroup(table: SlotsTable, key: SameTimeKey): SQL {
  return and(
    eq(table.shopId, key.shopId),
    lt(table.startAt, key.endAt),
    gt(table.endAt, key.startAt),
    key.designerId === null
      ? undefined
      : or(isNull(table.designerId), eq(table.designerId, key.designerId)),
  )!;
}

/** 샵 줄을 잠근다. 같은 샵의 홀딩·결제 확정·다시 열기가 차례로 돌게 한다(DB 트리거도 같은 줄을 잠근다) */
export async function lockShopRow(db: Pick<Db, 'execute'>, shopId: string): Promise<void> {
  await db.execute(sql`select 1 from ${shops} where ${shops.id} = ${shopId} for no key update`);
}

/** 매물 하나의 묶음 값. 없으면 null */
export async function readSameTimeKey(
  db: DbReader,
  slotId: string,
): Promise<(SameTimeKey & { id: string }) | null> {
  const [row] = await db
    .select({
      id: slots.id,
      shopId: slots.shopId,
      startAt: slots.startAt,
      endAt: slots.endAt,
      designerId: slots.designerId,
    })
    .from(slots)
    .where(eq(slots.id, slotId));
  return row ?? null;
}

/**
 * 같은 묶음의 다른 매물 중 예약됐거나(reserved) 지금 결제 중인(홀딩이 살아 있는) 것이 있으면 그 종류, 없으면 null.
 * 홀딩·결제 확정이 샵 줄을 잠근 뒤 부른다
 */
export async function sameTimeConflict(
  db: DbReader,
  input: { key: SameTimeKey; slotId: string; now: Date },
): Promise<'reserved' | 'held' | null> {
  const rows = await db
    .select({ status: slots.status, holdExpiresAt: slots.holdExpiresAt })
    .from(slots)
    .where(
      and(
        sameTimeGroup(slots, input.key),
        ne(slots.id, input.slotId),
        or(
          eq(slots.status, 'reserved'),
          // 미리 올린 매물은 게시 시각이 지나도 DB 상태가 scheduled라 둘 다 본다(#764). 홀딩은 지금 게시중인 매물에만 걸린다
          and(
            inArray(slots.status, ['scheduled', 'published']),
            gt(slots.holdExpiresAt, input.now),
          ),
        ),
      ),
    );
  if (rows.some((row) => row.status === 'reserved')) return 'reserved';
  return rows.length > 0 ? 'held' : null;
}

/**
 * 고객 목록·상세의 "다른 고객이 결제 중"(연결 21): 바깥 쿼리의 slots 줄과 같은 묶음의 다른 매물이 지금 홀딩 중이면 참.
 * 지금 slotIsOnHold(now)와 or로 묶어 쓴다. 예: .where(or(slotIsOnHold(now), sameTimeHeldSql(now, customerId)))
 * viewerCustomerId를 주면 보는 손님 본인의 홀딩은 뺀다(#615 정찬형). 그 손님이 이 매물로 [예약하기]를 누르면
 * acquireHold가 ALREADY_HOLDING(결제 중인 매물)으로 안내하므로 "다른 고객이 결제 중"으로 보이지 않게 한다
 */
export function sameTimeHeldSql(now: Date, viewerCustomerId?: string | null): SQL {
  // sql``에 별칭 표를 바로 넣으면 별칭 이름만 나와서(from 절에 원래 표가 빠진다) from "slots" as 별칭을 직접 쓴다
  const other = alias(slots, 'same_time_other');
  const held = and(
    eq(other.shopId, slots.shopId),
    lt(other.startAt, slots.endAt),
    gt(other.endAt, slots.startAt),
    or(isNull(other.designerId), isNull(slots.designerId), eq(other.designerId, slots.designerId)),
    ne(other.id, slots.id),
    // 미리 올린 매물은 게시 시각이 지나도 DB 상태가 scheduled다(#764)
    inArray(other.status, ['scheduled', 'published']),
    gt(other.holdExpiresAt, now),
    viewerCustomerId
      ? or(isNull(other.holdCustomerId), ne(other.holdCustomerId, viewerCustomerId))
      : undefined,
  );
  return sql`exists (select 1 from ${slots} as same_time_other where ${held})`;
}

/**
 * 결제가 확정돼 예약된 매물(slotId)과 같은 묶음의 판매 전 한 시술 매물을 마감한다(사유 same_time_booked). 마감한 매물 id를 돌려준다.
 * 시간대 안에서 손님이 만든 칸은 시간대 계산이 그 시간을 빼서 건드리지 않는다. 결제 확정과 같은 트랜잭션에서 부른다
 */
export async function closeSameTimeSlots(
  tx: DbWriter,
  input: { slotId: string; now: Date },
): Promise<string[]> {
  const key = await readSameTimeKey(tx, input.slotId);
  if (!key) return [];
  const closed = await tx
    .update(slots)
    .set({ status: 'closed', closeReason: 'same_time_booked', closedAt: input.now })
    .where(
      and(
        sameTimeGroup(slots, key),
        ne(slots.id, input.slotId),
        isNull(slots.windowId),
        inArray(slots.status, ['scheduled', 'published']),
      ),
    )
    .returning({ id: slots.id });
  return closed.map((row) => row.id);
}

/**
 * 같이 마감된 매물 중 지금 다시 열 수 있는 것의 조건(cancelled = 취소된 예약의 매물).
 * 같은 묶음이고 사유 same_time_booked로 마감된 한 시술 매물이고, 시작 전이고,
 * 그 매물의 묶음에 다른 예약된 매물이 없고, 같은 서비스·같은 시각으로 새로 올린 매물이 없을 때만
 */
function reopenableSlots(cancelled: SameTimeKey & { id: string }, now: Date): SQL {
  const reservedNow = alias(slots, 'same_time_reserved');
  const sameMenuStart = alias(slots, 'same_time_menu_start');
  return and(
    sameTimeGroup(slots, cancelled),
    ne(slots.id, cancelled.id),
    isNull(slots.windowId),
    eq(slots.status, 'closed'),
    eq(slots.closeReason, 'same_time_booked'),
    gt(slots.startAt, now),
    sql`not exists (select 1 from ${slots} as same_time_reserved where ${and(
      eq(reservedNow.shopId, slots.shopId),
      lt(reservedNow.startAt, slots.endAt),
      gt(reservedNow.endAt, slots.startAt),
      or(
        isNull(reservedNow.designerId),
        isNull(slots.designerId),
        eq(reservedNow.designerId, slots.designerId),
      ),
      ne(reservedNow.id, slots.id),
      eq(reservedNow.status, 'reserved'),
    )})`,
    // 숨긴 디자이너의 매물은 다시 팔지 않는다(S-414, DESIGNER-03)
    sql`not exists (select 1 from ${designers} where ${designers.id} = ${slots.designerId} and ${designers.hiddenAt} is not null)`,
    sql`not exists (select 1 from ${slots} as same_time_menu_start where ${and(
      eq(sameMenuStart.menuId, slots.menuId),
      eq(sameMenuStart.startAt, slots.startAt),
      ne(sameMenuStart.id, slots.id),
      isNull(sameMenuStart.windowId),
      inArray(sameMenuStart.status, ['scheduled', 'published', 'reserved']),
    )})`,
  )!;
}

/** 샵이 매물을 다시 올릴 수 있는지(재등록 S-408과 같은 기준: 승인됐고 게시 멈춤이 아님) */
async function shopCanRelist(db: DbReader, shopId: string): Promise<boolean> {
  const [shop] = await db
    .select({ id: shops.id })
    .from(shops)
    .where(and(eq(shops.id, shopId), eq(shops.status, 'approved'), isNull(shops.publishPausedAt)));
  return shop !== undefined;
}

/**
 * 취소된 예약의 매물(slotId)과 같이 마감된 매물을 다시 연다. 게시 시각 전이면 게시예정, 지났으면 게시중이 된다. 다시 연 매물 id를 돌려준다.
 * 디자이너 이름은 지금 이름으로 바꾼다. 마감돼 있는 사이 이름을 바꿨으면 예전 이름이 남아 있다(S-414, DESIGNER-04).
 * 다시 연 매물에는 다시 연 시각(reopened_at)을 남긴다. 조건 알림이 이 시각을 게시 시각처럼 보고 5분 작업에서 보낸다(#750 12/11).
 * 샵이 승인 상태가 아니거나 게시를 멈췄으면 열지 않는다. 취소와 같은 트랜잭션에서 부른다(샵 줄을 잠근다)
 */
export async function reopenSameTimeSlots(
  tx: DbWriter,
  input: { slotId: string; now: Date },
): Promise<string[]> {
  const key = await readSameTimeKey(tx, input.slotId);
  if (!key) return [];
  await lockShopRow(tx, key.shopId);
  if (!(await shopCanRelist(tx, key.shopId))) return [];
  const reopened = await tx
    .update(slots)
    .set({
      status: sql`case when ${slots.publishAt} > ${input.now.toISOString()}::timestamptz then 'scheduled' else 'published' end`,
      closeReason: null,
      closedAt: null,
      reopenedAt: input.now,
      designerName: sql`(select ${designers.name} from ${designers} where ${designers.id} = ${slots.designerId})`,
    })
    .where(reopenableSlots(key, input.now))
    .returning({ id: slots.id });
  return reopened.map((row) => row.id);
}

/** 원장님 사정 취소 뒤 [다시 열기] 상태(연결 21, 정민석 화면) */
export type SameTimeReopenState =
  | { status: 'available'; slotCount: number; windowCount: number }
  | { status: 'done' | 'not_owner_fault' | 'started' | 'shop_closed' };

async function readOwnerFaultReservation(
  db: DbReader,
  input: { reservationId: string; shopId: string },
) {
  const [row] = await db
    .select({
      slotId: reservations.slotId,
      status: reservations.status,
      cancelActor: reservations.cancelActor,
      reopenedAt: reservations.sameTimeReopenedAt,
      startAt: slots.startAt,
    })
    .from(reservations)
    .innerJoin(slots, eq(slots.id, reservations.slotId))
    .where(and(eq(reservations.id, input.reservationId), eq(slots.shopId, input.shopId)));
  return row ?? null;
}

/**
 * 원장님 사정으로 취소한 예약(그 샵의 것)의 [다시 열기] 상태. 취소를 마친 화면과 예약 상세가 [다시 열기]를 보여 줄지, 몇 개인지 정한다.
 * - available: 다시 열 수 있는 것이 있다. slotCount는 같이 마감된 한 시술 매물 수, windowCount는 그 시간이 막혀 있는 시간대 수
 *   (취소한 시간과 겹치고 같은 묶음 디자이너 서비스가 든, 끝나지 않은 게시예정·게시중 시간대, S-110 2-2)
 * - done: 이미 다시 열었다 / not_owner_fault: 원장님 사정 취소가 아니거나 다른 샵의 예약 / started: 시작 시각이 지났다 /
 *   shop_closed: 샵이 승인 상태가 아니거나 게시를 멈췄다. 다시 열 매물도 막힌 시간대도 없으면 done이다
 */
export async function readSameTimeReopen(
  db: DbReader,
  input: { reservationId: string; shopId: string; now: Date },
): Promise<SameTimeReopenState> {
  const row = await readOwnerFaultReservation(db, input);
  if (!row || row.status !== 'cancelled' || row.cancelActor !== 'owner_fault') {
    return { status: 'not_owner_fault' };
  }
  if (row.reopenedAt) return { status: 'done' };
  if (row.startAt.getTime() <= input.now.getTime()) return { status: 'started' };
  if (!(await shopCanRelist(db, input.shopId))) return { status: 'shop_closed' };
  const key = await readSameTimeKey(db, row.slotId);
  if (!key) return { status: 'not_owner_fault' };
  const [count] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(slots)
    .where(reopenableSlots(key, input.now));
  const slotCount = count?.n ?? 0;
  const windowCount = await countHeldWindows(db, key, input.now);
  return slotCount > 0 || windowCount > 0
    ? { status: 'available', slotCount, windowCount }
    : { status: 'done' };
}

/** 원장님 사정 취소로 그 시간이 막혀 있는 시간대 수: 취소한 시간과 겹치고 같은 묶음 디자이너의 서비스가 든, 끝나지 않은 게시예정·게시중 시간대 */
async function countHeldWindows(db: DbReader, key: SameTimeKey, now: Date): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(distinct ${slotWindows.id})::int` })
    .from(slotWindows)
    .innerJoin(slotWindowMenus, eq(slotWindowMenus.windowId, slotWindows.id))
    .where(
      and(
        eq(slotWindows.shopId, key.shopId),
        inArray(slotWindows.status, ['scheduled', 'published']),
        lt(slotWindows.startAt, key.endAt),
        gt(slotWindows.endAt, key.startAt),
        gt(slotWindows.endAt, now),
        key.designerId === null
          ? undefined
          : or(isNull(slotWindowMenus.designerId), eq(slotWindowMenus.designerId, key.designerId)),
      ),
    );
  return row?.n ?? 0;
}

/**
 * 원장님 사정 취소 뒤 [다시 열기]. 그 샵의 원장님 사정 취소 예약일 때만, 한 번만 연다(다시 연 시각을 남긴다).
 * 다시 연 시각을 남기면 시간대에서 막아 둔 그 시간도 풀린다(S-110 2-2).
 * 결과는 readSameTimeReopen과 같은 모양이고, 열었으면 다시 연 매물 수와 풀린 시간대 수를 같이 준다. 부른 쪽이 원장님 권한(requireOwner)을 먼저 확인한다
 */
export async function reopenSameTimeAfterOwnerFault(
  tx: DbWriter,
  input: { reservationId: string; shopId: string; now: Date },
): Promise<SameTimeReopenState | { status: 'reopened'; slotCount: number; windowCount: number }> {
  const state = await readSameTimeReopen(tx, input);
  if (state.status !== 'available') return state;
  const [marked] = await tx
    .update(reservations)
    .set({ sameTimeReopenedAt: input.now })
    .where(and(eq(reservations.id, input.reservationId), isNull(reservations.sameTimeReopenedAt)))
    .returning({ slotId: reservations.slotId });
  // 두 번 눌러도 한 번만 연다(먼저 누른 쪽이 다시 연 시각을 남겼다)
  if (!marked) return { status: 'done' };
  const reopened = await reopenSameTimeSlots(tx, { slotId: marked.slotId, now: input.now });
  return { status: 'reopened', slotCount: reopened.length, windowCount: state.windowCount };
}

/** 손님 취소·합의 후 취소·운영자 취소·무효 때: 같이 마감된 매물을 다시 열고, 예약에 다시 연 시각을 남긴다 */
export async function reopenSameTimeAfterCancel(
  tx: DbWriter,
  input: { reservationId: string; slotId: string; now: Date },
): Promise<string[]> {
  await tx
    .update(reservations)
    .set({ sameTimeReopenedAt: input.now })
    .where(and(eq(reservations.id, input.reservationId), isNull(reservations.sameTimeReopenedAt)));
  return reopenSameTimeSlots(tx, { slotId: input.slotId, now: input.now });
}
