// 원장님 대시보드 조회 (DB, O9, S-401, #21 Q12). 이 화면에서만 쓰는 서버 코드라 화면 폴더에 둔다.
// 모든 조회는 shopId로 그 샵 매물만 본다. 예약자 정보(이름·연락처)는 여기서 읽지 않는다(예약 상세 O11).
// 시간대 매물(#308)도 같이 읽는다. 시간대의 서비스와 이미 찬 시간은 강규민 시간대 읽기(server/slot-windows/store)를 같이 쓴다.
// 매물 줄은 원장님이 올린 매물과 결제가 끝난 시간대 칸만 보인다(ownerListedSlot, WINDOW-08). 손님이 결제 중인 시간대 칸은
// 마감한 시간대에 남아 있으면 그 시간대 줄에서 알린다(keptSlots, WINDOW-06).

import 'server-only';

import { and, asc, eq, gt, gte, inArray, isNotNull, isNull, lt, lte, or } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

import { getDb } from '@/db';
import { orders, reservations, slots, slotWindows } from '@/db/schema';
import type { SlotCloseReason, SlotStatus, SlotWindowStatus } from '@/db/schema/slots';
import { canHandleDesigner, ownDesignerCondition } from '@/server/auth';
import { windowStatus } from '@/server/slot-windows';
import { readOccupiedRanges, readWindowBlocks, readWindowMenus } from '@/server/slot-windows/store';
import { ownerListedSlot } from '@/server/slots/visibility';
import { type AdminCloseCode, toAdminNoticeCode } from '@/server/policy';

import { toChosenOptions } from '../reservations/reservation-detail';
import type { ShopScope } from '../shop-scope';
import type { DashboardSlot, DashboardWindow, KeptSlotSummary, NeedsVisitSlot } from './dashboard';

type Db = Pick<ReturnType<typeof getDb>, 'select'>;

/** 이 매물로 재등록한 새 매물(O13). '취소' 매물 줄에 [재등록]·"재등록함"을 고른다 */
const relisted = alias(slots, 'relisted');

const slotColumns = {
  id: slots.id,
  status: slots.status,
  startAt: slots.startAt,
  endAt: slots.endAt,
  publishAt: slots.publishAt,
  createdAt: slots.createdAt,
  menuName: slots.menuName,
  listPrice: slots.listPrice,
  salePrice: slots.salePrice,
  discountRate: slots.discountRate,
  newCustomerOnly: slots.newCustomerOnly,
  holdCustomerId: slots.holdCustomerId,
  holdExpiresAt: slots.holdExpiresAt,
  closeReason: slots.closeReason,
  adminCloseCode: slots.adminCloseCode,
  windowId: slots.windowId,
  reservationId: reservations.id,
  reservationCode: reservations.code,
  relistedSlotId: relisted.id,
};

/** 왼쪽 조인이라 없으면 null인 칸 */
type JoinedKey = 'reservationId' | 'reservationCode' | 'relistedSlotId';

type SlotRow = {
  [K in keyof typeof slotColumns]: K extends JoinedKey
    ? string | null
    : (typeof slots.$inferSelect)[Exclude<K, JoinedKey>];
};

/**
 * 운영자 마감이면 원장님에게 보여 줄 사유 코드(#489, #499). DB check가 운영자 마감일 때만 목록 안의 코드를 받아서
 * 보통 그대로이고, 혹시 목록 밖이면 기타(other)로 본다(toAdminNoticeCode). 운영자 마감이 아니면 null
 */
function adminCloseCodeOf(row: {
  closeReason: string | null;
  adminCloseCode: string | null;
}): AdminCloseCode | null {
  return row.closeReason === 'admin' ? toAdminNoticeCode('close', row.adminCloseCode) : null;
}

/** DB 줄을 대시보드 값(DashboardSlot)으로: 시각은 ISO 문자열로 바꾸고 상태·마감 사유 타입을 좁힌다 */
function toDashboardSlot(row: SlotRow): DashboardSlot {
  return {
    kind: 'slot',
    ...row,
    // status는 DB 제약(slots_status_check)으로 여섯 값만 들어간다
    status: row.status as SlotStatus,
    // 마감 사유는 DB 제약(slots_close_reason_check)으로 SLOT_CLOSE_REASONS 값만 들어간다
    closeReason: row.closeReason as SlotCloseReason | null,
    adminCloseCode: adminCloseCodeOf(row),
    startAt: row.startAt.toISOString(),
    endAt: row.endAt.toISOString(),
    publishAt: row.publishAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    holdExpiresAt: row.holdExpiresAt?.toISOString() ?? null,
  };
}

/**
 * from(오늘 0시) 이후에 시작하는 그 샵 매물(전체·오늘·예정 탭). 시작 시각 순서.
 * 시간대 안에서 손님이 만든 칸은 결제가 끝난 것(예약됨·완료·취소)만 보인다. 손님이 아직 결제 중인 칸과 결제 없이 비운 칸
 * (hold_released)은 원장님이 올린 매물이 아니라서 공통 조건 ownerListedSlot으로 뺀다(#308 ③④, WINDOW-08).
 * 원장님이 올린 매물은 손님이 결제 중이어도 그대로 보인다("다른 고객이 결제 중" 배지)
 */
export async function selectDashboardSlots(
  db: Db,
  scope: ShopScope,
  from: Date,
): Promise<DashboardSlot[]> {
  const rows = await db
    .select(slotColumns)
    .from(slots)
    .leftJoin(reservations, eq(reservations.slotId, slots.id))
    .leftJoin(relisted, eq(relisted.relistedFromSlotId, slots.id))
    .where(
      and(
        eq(slots.shopId, scope.shopId),
        ownDesignerCondition(scope, slots.designerId),
        gte(slots.startAt, from),
        ownerListedSlot(),
      ),
    )
    .orderBy(asc(slots.startAt));
  return rows.map(toDashboardSlot);
}

/**
 * "처리 필요"(#21 Q12): 시작 시각이 지났는데 방문·노쇼를 기록하지 않은 예정 예약. 날짜와 상관없이 오래된 것부터.
 * 자동으로 처리하지 않고 원장님이 처리할 때까지 계속 보여준다(정산 기준일까지 안 되면 운영자가 확인).
 * 방문 완료 창에서 하지 않은 옵션을 고르게 손님이 고른 옵션(주문에 복사된 줄, S-111 ②)을 같이 읽는다
 */
export async function selectNeedsVisitRecord(
  db: Db,
  scope: ShopScope,
  now: Date,
): Promise<NeedsVisitSlot[]> {
  const rows = await db
    .select({ ...slotColumns, chosenOptions: orders.extraOptions })
    .from(slots)
    .innerJoin(reservations, eq(reservations.slotId, slots.id))
    .innerJoin(orders, eq(orders.id, reservations.orderId))
    .leftJoin(relisted, eq(relisted.relistedFromSlotId, slots.id))
    .where(
      and(
        eq(slots.shopId, scope.shopId),
        ownDesignerCondition(scope, slots.designerId),
        lte(slots.startAt, now),
        eq(reservations.status, 'confirmed'),
        isNull(reservations.visitResult),
      ),
    )
    .orderBy(asc(slots.startAt));
  return rows.map(({ chosenOptions, ...row }) => ({
    ...toDashboardSlot(row),
    chosenOptions: toChosenOptions(chosenOptions),
  }));
}

/**
 * from(오늘 0시) 이후에 시작하는 그 샵 시간대 매물(#308). 시작 시각 순서. 마감한 시간대도 보여준다(매물 마감과 같다).
 * 상태는 지금(now) 기준 windowStatus: 게시 전이면 게시예정, 남은 시간에 들어가는 서비스가 없으면 full, 끝났거나 마감했으면 마감.
 * 이미 찬 시간은 그 샵의 게시예정·게시중·예약됨 매물이다(결제 없이 끝난 홀딩 칸은 비어 있는 것으로 본다).
 * 원장님이 마감한 시간대에는 손님이 결제 중이라 남긴 칸(keptSlots)을 같이 준다. 결제하면 예약 줄로 옮겨 가고, 결제 없이 끝나면
 * 결제 정리 작업(10분마다)이 닫아서 빠진다.
 * 디자이너는 자기 서비스가 든 시간대만 보고, 서비스와 상태도 자기 서비스로만 계산한다(S-415).
 * before를 주면 그 시각 전에 시작하는 시간대만 읽는다(예약 현황 캘린더 S-402가 한 주·하루씩 읽는다).
 * ongoing이면 from 전에 시작했어도 아직 끝나지 않은 시간대를 같이 읽는다. 새벽까지 여는 샵의 시간대는 밤 12시가 지나도 고객에게
 * 보이므로 대시보드에서 끝날 때까지 고치고 마감할 수 있게 한다(WINDOW-11)
 */
export async function selectDashboardWindows(
  db: Db,
  scope: ShopScope,
  from: Date,
  now: Date,
  { before, ongoing = false }: { before?: Date; ongoing?: boolean } = {},
): Promise<DashboardWindow[]> {
  const { shopId } = scope;
  const rows = await db
    .select({
      id: slotWindows.id,
      startAt: slotWindows.startAt,
      endAt: slotWindows.endAt,
      publishAt: slotWindows.publishAt,
      createdAt: slotWindows.createdAt,
      status: slotWindows.status,
      closeReason: slotWindows.closeReason,
      adminCloseCode: slotWindows.adminCloseCode,
      newCustomerOnly: slotWindows.newCustomerOnly,
    })
    .from(slotWindows)
    .where(
      and(
        eq(slotWindows.shopId, shopId),
        ongoing
          ? or(gte(slotWindows.startAt, from), gt(slotWindows.endAt, now))
          : gte(slotWindows.startAt, from),
        before ? lt(slotWindows.startAt, before) : undefined,
      ),
    )
    .orderBy(asc(slotWindows.startAt));
  if (rows.length === 0) return [];

  const to = new Date(Math.max(...rows.map((row) => row.endAt.getTime())));
  const [menusByWindow, occupied, blocksByWindow, keptByWindow] = await Promise.all([
    readWindowMenus(
      db,
      rows.map((row) => row.id),
    ),
    readOccupiedRanges(db, { shopId, from, to, now }),
    // 부분 마감(S-210)으로 막은 시간은 그 시간대에만 더한다(강규민 #707 3번)
    readWindowBlocks(
      db,
      rows.map((row) => row.id),
    ),
    selectKeptSlots(
      db,
      scope,
      rows.filter((row) => row.status === 'closed').map((row) => row.id),
    ),
  ]);
  return rows.flatMap((row) => {
    const allMenus = menusByWindow.get(row.id) ?? [];
    const menus = allMenus.filter((menu) => canHandleDesigner(scope, menu.designerId));
    if (scope.role === 'designer' && menus.length === 0) return [];
    return {
      kind: 'window',
      id: row.id,
      startAt: row.startAt.toISOString(),
      endAt: row.endAt.toISOString(),
      publishAt: row.publishAt.toISOString(),
      createdAt: row.createdAt.toISOString(),
      state: windowStatus({
        // status는 DB 제약(slot_windows_status_check)으로 세 값만 들어간다
        status: row.status as SlotWindowStatus,
        publishAt: row.publishAt,
        window: { start: row.startAt, end: row.endAt },
        menus,
        occupied: [...occupied, ...(blocksByWindow.get(row.id) ?? [])],
        now,
      }),
      closeReason: row.closeReason as SlotCloseReason | null,
      adminCloseCode: adminCloseCodeOf(row),
      newCustomerOnly: row.newCustomerOnly,
      menus: menus.map((menu) => ({
        menuId: menu.menuId,
        name: menu.name,
        listPrice: menu.listPrice,
        discountRate: menu.discountRate,
      })),
      shared: menus.length < allMenus.length,
      keptSlots: keptByWindow.get(row.id) ?? [],
    };
  });
}

/**
 * 원장님이 마감한 시간대(closedWindowIds)마다 손님이 결제 중이라 남긴 칸. 시작 시각 순서.
 * 마감(closeWindow)이 남기는 칸과 같은 조건이다: 시간대 안에서 홀딩으로 만든 게시중 칸(홀딩이 살아 있거나 결제 확인을 기다리는 칸).
 * 홀딩이 끝났는데 결제 정리 작업이 아직 닫지 않은 칸도 닫힐 때까지는 남아 있는 것으로 보여준다
 */
async function selectKeptSlots(
  db: Db,
  scope: ShopScope,
  closedWindowIds: string[],
): Promise<Map<string, KeptSlotSummary[]>> {
  const byWindow = new Map<string, KeptSlotSummary[]>();
  if (closedWindowIds.length === 0) return byWindow;
  const rows = await db
    .select({
      windowId: slots.windowId,
      startAt: slots.startAt,
      endAt: slots.endAt,
      menuName: slots.menuName,
    })
    .from(slots)
    .where(
      and(
        eq(slots.shopId, scope.shopId),
        ownDesignerCondition(scope, slots.designerId),
        inArray(slots.windowId, closedWindowIds),
        eq(slots.status, 'published'),
        isNotNull(slots.holdExpiresAt),
      ),
    )
    .orderBy(asc(slots.startAt));
  for (const row of rows) {
    // where에서 그 시간대들 안의 칸만 골라서 window_id가 늘 있다
    const windowId = row.windowId!;
    const kept = byWindow.get(windowId) ?? [];
    kept.push({
      startAt: row.startAt.toISOString(),
      endAt: row.endAt.toISOString(),
      menuName: row.menuName,
    });
    byWindow.set(windowId, kept);
  }
  return byWindow;
}
