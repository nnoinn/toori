// 핵심 지표 계산 (A-106 운영자 핵심 지표 ↔ S-504 원장님 통계, 연결 28, #641·#651). 서버에서만 부른다.
// 권한은 보지 않는다: 운영자 화면은 requireAdmin 뒤에, 원장님 화면은 세션의 샵(requireOwner의 shopId)으로 부른다.
//
// 기간은 서비스 시작 시각 [from, to)이다(시간대 매물은 시간대의 시작). 방문·취소 처리일 기준인 원장님 통계 위 카드와는
// 달이 바뀔 때 조금 다를 수 있다. 아직 끝나지 않은 기간은 부르는 쪽이 to를 지금으로 맞춘다

import 'server-only';

import {
  and,
  count,
  eq,
  gt,
  gte,
  inArray,
  isNull,
  isNotNull,
  lt,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';

import type { getDb } from '@/db';
import {
  customers,
  profiles,
  reservations,
  slots,
  slotWindowBlocks,
  slotWindowMenus,
  slotWindows,
} from '@/db/schema';
import type { SlotCloseReason } from '@/db/schema/slots';
import { samePersonKey, VISITED_RESERVATION_STATUSES } from '@/server/customers/new-customer';
import { DISCOUNT_RATE_OPTIONS } from '@/server/policy';
import type { BusyRange } from '@/server/slot-windows/starts';

import type { SalesMetrics, SlotSales } from './types';
import { windowMinutes, type WindowUsage } from './window-minutes';

export type DbReader = Pick<ReturnType<typeof getDb>, 'select' | 'selectDistinct'>;

export type MetricsPeriod = {
  /** 없으면 모든 샵(A-106), 있으면 그 샵만 */
  shopId?: string;
  /** 서비스 시작 시각 [from, to) */
  from: Date;
  to: Date;
};

/**
 * 판매율 분모에서 빼는 마감인지(11/29 nnoinn, #641 3장 2번): 팔릴 기회가 끝까지 없었던 매물이다.
 * 사유가 늘면 여기서 정해야 타입 검사를 통과한다
 */
const EXCLUDED_CLOSE_REASONS: Record<SlotCloseReason, boolean> = {
  // 원장님이 직접 마감
  other_channel: true,
  mistake: true,
  other: true,
  admin: true,
  account_withdrawal: true,
  same_time_booked: true,
  // 🟡 디자이너를 숨기며 같이 마감(S-414). 11/29 결정 뒤에 생긴 사유인데, 탈퇴 일괄 마감과 같은 까닭으로 뺀다
  designer_hidden: true,
  // 시간대 안에서 손님이 만든 칸에만 생긴다. 한 시술 매물에는 없다
  hold_released: false,
};
const excludedReasons = Object.entries(EXCLUDED_CLOSE_REASONS)
  .filter(([, excluded]) => excluded)
  .map(([reason]) => reason);

/** 한 샵이나 모든 샵의 판매율·노쇼율·신규·재방문 재료를 한 번에 센다 */
export async function getSalesMetrics(db: DbReader, period: MetricsPeriod): Promise<SalesMetrics> {
  const [slotSales, windows, visits, people] = await Promise.all([
    readSlotSales(db, period),
    readWindowMinutes(db, period),
    readVisits(db, period),
    readCustomers(db, period),
  ]);
  return { ...slotSales, windows, visits, customers: people };
}

/** 시작 시각이 기간 안이고, 샵을 골랐으면 그 샵 것 */
export function inPeriod(table: typeof slots | typeof slotWindows, period: MetricsPeriod): SQL {
  return and(
    period.shopId === undefined ? undefined : eq(table.shopId, period.shopId),
    gte(table.startAt, period.from),
    lt(table.startAt, period.to),
  )!;
}

/** 게시된 적 있는 것만: 게시 시각 전에 마감했으면 손님에게 보인 적이 없다 */
export function wasPublished(table: typeof slots | typeof slotWindows): SQL {
  return or(isNull(table.closedAt), gte(table.closedAt, table.publishAt))!;
}

async function readSlotSales(
  db: DbReader,
  period: MetricsPeriod,
): Promise<Pick<SalesMetrics, 'slots' | 'byDiscountRate'>> {
  const rows = await db
    .select({
      discountRate: slots.discountRate,
      posted: count(),
      // 예약은 결제가 확정될 때 생기고 매물 하나에 하나뿐이다
      sold: count(reservations.id),
      excluded: sql<number>`count(*) filter (where ${and(
        eq(slots.status, 'closed'),
        inArray(slots.closeReason, excludedReasons),
      )})`.mapWith(Number),
    })
    .from(slots)
    .leftJoin(reservations, eq(reservations.slotId, slots.id))
    .where(and(inPeriod(slots, period), isNull(slots.windowId), wasPublished(slots)))
    .groupBy(slots.discountRate);

  const total: SlotSales = { posted: 0, sold: 0, excluded: 0 };
  for (const row of rows) {
    total.posted += row.posted;
    total.sold += row.sold;
    total.excluded += row.excluded;
  }
  return {
    slots: total,
    byDiscountRate: DISCOUNT_RATE_OPTIONS.map((discountRate) => {
      const row = rows.find((found) => found.discountRate === discountRate);
      return {
        discountRate,
        posted: row?.posted ?? 0,
        sold: row?.sold ?? 0,
        excluded: row?.excluded ?? 0,
      };
    }),
  };
}

async function readWindowMinutes(
  db: DbReader,
  period: MetricsPeriod,
): Promise<SalesMetrics['windows']> {
  const target = and(inPeriod(slotWindows, period), wasPublished(slotWindows));
  const [menuRows, blockRows, reservationRows] = await Promise.all([
    db
      .selectDistinct({
        windowId: slotWindows.id,
        start: slotWindows.startAt,
        end: slotWindows.endAt,
        closedAt: slotWindows.closedAt,
        designerId: slotWindowMenus.designerId,
      })
      .from(slotWindows)
      .innerJoin(slotWindowMenus, eq(slotWindowMenus.windowId, slotWindows.id))
      .where(target),
    db
      .select({
        windowId: slotWindowBlocks.windowId,
        start: slotWindowBlocks.startAt,
        end: slotWindowBlocks.endAt,
        designerId: slotWindowBlocks.designerId,
      })
      .from(slotWindowBlocks)
      .innerJoin(slotWindows, eq(slotWindows.id, slotWindowBlocks.windowId))
      .where(target),
    // 이 시간대에서 생긴 예약(취소돼도 판매다)과, 같은 샵에서 시간이 겹치는 다른 매물의 예약
    db
      .select({
        windowId: slotWindows.id,
        own: sql<boolean>`${slots.windowId} is not distinct from ${slotWindows.id}`,
        start: slots.startAt,
        end: slots.endAt,
        designerId: slots.designerId,
      })
      .from(slotWindows)
      .innerJoin(
        slots,
        and(
          eq(slots.shopId, slotWindows.shopId),
          lt(slots.startAt, slotWindows.endAt),
          gt(slots.endAt, slotWindows.startAt),
        ),
      )
      .innerJoin(reservations, eq(reservations.slotId, slots.id))
      .where(and(target, or(eq(slots.windowId, slotWindows.id), keepsTimeTaken()))),
  ]);

  const windows = new Map<
    string,
    Omit<WindowUsage, 'designerIds' | 'reserved' | 'blocked'> & {
      designerIds: (string | null)[];
      reserved: BusyRange[];
      blocked: BusyRange[];
    }
  >();
  for (const { windowId, designerId, ...window } of menuRows) {
    const found = windows.get(windowId);
    if (found) found.designerIds.push(designerId);
    else windows.set(windowId, { ...window, designerIds: [designerId], reserved: [], blocked: [] });
  }
  for (const { windowId, ...block } of blockRows) windows.get(windowId)?.blocked.push(block);
  for (const { windowId, own, ...range } of reservationRows) {
    const window = windows.get(windowId);
    (own ? window?.reserved : window?.blocked)?.push(range);
  }

  const total = { openMinutes: 0, reservedMinutes: 0 };
  for (const window of windows.values()) {
    const minutes = windowMinutes(window);
    total.openMinutes += minutes.openMinutes;
    total.reservedMinutes += minutes.reservedMinutes;
  }
  return total;
}

/**
 * 다른 매물의 예약이 시간대의 시간을 끝까지 막았는지(S-110). 취소되면 그 시간이 다시 열리므로 빼지 않는다.
 * 원장님 사정 취소만 원장님이 [다시 열기]를 누를 때까지 막아 둔다(occupyingSlot과 같은 규칙)
 */
function keepsTimeTaken(): SQL {
  return or(
    inArray(reservations.status, ['confirmed', 'completed']),
    and(eq(reservations.cancelActor, 'owner_fault'), isNull(reservations.sameTimeReopenedAt)),
  )!;
}

/** 방문·노쇼로 처리한 예약. 처리 전 예약, 취소된 예약, 무효(A-108)는 세지 않는다 */
async function readVisits(db: DbReader, period: MetricsPeriod): Promise<SalesMetrics['visits']> {
  const rows = await db
    .select({ result: reservations.visitResult, visits: count() })
    .from(reservations)
    .innerJoin(slots, eq(slots.id, reservations.slotId))
    .where(
      and(
        inPeriod(slots, period),
        eq(reservations.status, 'completed'),
        isNotNull(reservations.visitResult),
        isNull(reservations.voidedAt),
      ),
    )
    .groupBy(reservations.visitResult);
  const countOf = (result: string) => rows.find((row) => row.result === result)?.visits ?? 0;
  return { visited: countOf('visited'), noShow: countOf('no_show') };
}

/**
 * 기간 안에 시작하는 확정·이용 완료(노쇼 포함) 예약의 손님을 샵마다 사람 수로 센다. 취소된 예약은 뺀다(X-104와 같은 이력 기준).
 * 그 샵에 기간 전 이력이 없으면 신규, 있으면 재방문이고, 한 사람이 기간 안에 여러 번 와도 한 번이다.
 * 🟡 예약에 남긴 신규 고객 표시(reservations.new_customer, X-209)는 쓰지 않는다: 0033 전 예약은 비어 있고, 예약한 순서로 남아서
 * 나중에 한 예약을 먼저 이용한 손님이 재방문이 된다
 */
async function readCustomers(
  db: DbReader,
  period: MetricsPeriod,
): Promise<SalesMetrics['customers']> {
  const firstVisitAt = sql`min(${slots.startAt})`;
  const people = db
    .select({
      isNew: sql<boolean>`${firstVisitAt} >= ${period.from.toISOString()}::timestamptz`.as(
        'is_new',
      ),
    })
    .from(reservations)
    .innerJoin(slots, eq(slots.id, reservations.slotId))
    .innerJoin(customers, eq(customers.id, reservations.customerId))
    .innerJoin(profiles, eq(profiles.id, customers.userId))
    .where(
      and(
        period.shopId === undefined ? undefined : eq(slots.shopId, period.shopId),
        lt(slots.startAt, period.to),
        inArray(reservations.status, [...VISITED_RESERVATION_STATUSES]),
      ),
    )
    .groupBy(slots.shopId, samePersonKey)
    // 기간 안에 온 사람만
    .having(sql`max(${slots.startAt}) >= ${period.from.toISOString()}::timestamptz`)
    .as('people');
  const [row] = await db
    .select({
      new: sql<number>`count(*) filter (where ${people.isNew})`.mapWith(Number),
      returning: sql<number>`count(*) filter (where not ${people.isNew})`.mapWith(Number),
    })
    .from(people);
  return row;
}
