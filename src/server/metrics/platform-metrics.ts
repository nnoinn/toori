// 운영자 핵심 지표 중 투리 전체 숫자 (A-106, docs/stage3-spec.md '지표 정의'). 서버에서만 부른다.
// 판매율·노쇼율·신규·재방문은 원장님 통계와 같이 쓰는 getSalesMetrics가 센다.
// 권한은 보지 않는다: 운영자 화면에서 requireAdmin 뒤에만 부른다.
//
// 기간 기준이 두 가지다. 무슨 일이 일어난 수(거래액·홀딩·게시·활성 샵·날짜별)는 그 일이 일어난 때,
// 매물의 결과(취소율·만족도·노출 시간)는 getSalesMetrics처럼 서비스 시작 시각이다. 끝나지 않은 기간은 부르는 쪽이 to를 지금으로 맞춘다

import 'server-only';

import {
  and,
  count,
  countDistinct,
  eq,
  exists,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';

import {
  customers,
  orders,
  profiles,
  reservationRatings,
  reservations,
  shops,
  slotHoldLogs,
  slots,
  slotWindows,
} from '@/db/schema';
import { CANCEL_ACTORS, type CancelActor } from '@/db/schema/payments';
import { KST_TIME_ZONE, kstDateKey, startOfKstDay } from '@/lib/time';
import { samePersonKey, VISITED_RESERVATION_STATUSES } from '@/server/customers/new-customer';
import { BOOKING_CLOSE_MINUTES, REUSE_DAYS } from '@/server/policy';

import { type DbReader, inPeriod, type MetricsPeriod, wasPublished } from './sales-metrics';
import type { DailyMetrics, PlatformMetrics } from './types';

const DAY_MS = 24 * 60 * 60 * 1000;

export type PlatformMetricsPeriod = Omit<MetricsPeriod, 'shopId'> & {
  /** 지금. 아직 진행 중인 홀딩을 가려낸다 */
  now: Date;
};

/** 투리 전체의 거래액·전환율·취소율·만족도·게시·노출·재이용 재료와 날짜별 수를 한 번에 센다 */
export async function getPlatformMetrics(
  db: DbReader,
  period: PlatformMetricsPeriod,
): Promise<PlatformMetrics> {
  const [days, holds, cancellations, ratings, activeShops, exposure, platform, sameShop] =
    await Promise.all([
      readDays(db, period),
      readHolds(db, period),
      readCancellations(db, period),
      readRatings(db, period),
      readActiveShops(db, period),
      readExposure(db, period),
      readReuse(db, period, 'platform'),
      readReuse(db, period, 'sameShop'),
    ]);
  return {
    ...days,
    holds,
    cancellations,
    ratings,
    activeShops,
    exposure,
    reuse: { platform, sameShop },
  };
}

/** 그 시각이 기간 [from, to) 안 */
function happenedIn(column: PgColumn, { from, to }: { from: Date; to: Date }): SQL {
  return and(gte(column, from), lt(column, to))!;
}

/** 한국 날짜 'YYYY-MM-DD'(kstDateKey와 같은 모양) */
function kstDay(column: PgColumn): SQL<string> {
  return sql<string>`to_char(${column} at time zone ${sql.raw(`'${KST_TIME_ZONE}'`)}, 'YYYY-MM-DD')`;
}

/** 기간에 든 한국 날짜 모두. 끝 시각(to)이 0시면 그날은 넣지 않는다 */
function kstDaysIn({ from, to }: { from: Date; to: Date }): string[] {
  const days: string[] = [];
  for (let day = startOfKstDay(from); day < to; day = new Date(day.getTime() + DAY_MS)) {
    days.push(kstDateKey(day));
  }
  return days;
}

/** 거래액, 게시한 매물 수, 날짜별 수. 같은 줄을 날짜마다 세고 더해서 카드와 그래프가 늘 맞는다 */
/** 거래액에 넣는 예약: 취소되거나 무효가 되지 않은 것(12/23). 노쇼는 위약금 100%라서 넣는다 */
const mut = () => (globalThis as { MUT?: string }).MUT;
const isKept = () =>
  mut() === 'status'
    ? sql`${reservations.voidedAt} is null`
    : mut() === 'void'
      ? sql`${reservations.status} <> 'cancelled'`
      : mut() === 'noshow'
        ? sql`${reservations.status} <> 'cancelled' and ${reservations.voidedAt} is null and ${reservations.visitResult} is distinct from 'no_show'`
        : sql`${reservations.status} <> 'cancelled' and ${reservations.voidedAt} is null`;
/** 예약 금액(쿠폰 전). 방문 처리나 환불 신청으로 돌려준 옵션은 뺀다(S-111) */
const bookingAmount = () =>
  mut() === 'booking-skip'
    ? sql`${orders.salePrice} + ${orders.optionsAmount}`
    : mut() === 'booking-option'
      ? sql`${orders.salePrice} - ${reservations.skippedOptionsAmount}`
      : sql`${orders.salePrice} + ${orders.optionsAmount} - ${reservations.skippedOptionsAmount}`;
/** 실제 결제액에서 돌려준 옵션을 뺀 금액. 쿠폰 때문에 결제액이 옵션보다 적으면 결제액까지만 돌려준다 */
const paidAmount = () =>
  mut() === 'paid-skip'
    ? sql`${orders.amount}`
    : mut() === 'paid-floor'
      ? sql`${orders.amount} - ${reservations.skippedOptionsAmount}`
      : sql`greatest(${orders.amount} - ${reservations.skippedOptionsAmount}, 0)`;

const sumWhere = (amount: SQL, where: SQL) =>
  sql<number>`coalesce(sum(${amount}) filter (where ${where}), 0)`.mapWith(Number);

async function readDays(
  db: DbReader,
  period: PlatformMetricsPeriod,
): Promise<Pick<PlatformMetrics, 'sales' | 'posted' | 'daily'>> {
  const slotDay = kstDay(slots.publishAt);
  const windowDay = kstDay(slotWindows.publishAt);
  const reservationDay = kstDay(reservations.createdAt);
  const [slotRows, windowRows, reservationRows] = await Promise.all([
    db
      .select({ date: slotDay, posted: count() })
      .from(slots)
      .where(and(happenedIn(slots.publishAt, period), isNull(slots.windowId), wasPublished(slots)))
      .groupBy(slotDay),
    db
      .select({ date: windowDay, posted: count() })
      .from(slotWindows)
      .where(and(happenedIn(slotWindows.publishAt, period), wasPublished(slotWindows)))
      .groupBy(windowDay),
    // 예약은 결제가 확정될 때 생긴다
    db
      .select({
        date: reservationDay,
        reservations: count(),
        bookingAmount: sumWhere(bookingAmount(), isKept()),
        paidAmount: sumWhere(paidAmount(), isKept()),
        cancelledAmount: sumWhere(
          bookingAmount(),
          mut() === 'cancelled-all' ? sql`true` : sql`not (${isKept()})`,
        ),
      })
      .from(reservations)
      .innerJoin(orders, eq(orders.id, reservations.orderId))
      .where(happenedIn(reservations.createdAt, period))
      .groupBy(reservationDay),
  ]);

  const daily: DailyMetrics[] = kstDaysIn(period).map((date) => ({
    date,
    slots: slotRows.find((row) => row.date === date)?.posted ?? 0,
    windows: windowRows.find((row) => row.date === date)?.posted ?? 0,
    reservations: reservationRows.find((row) => row.date === date)?.reservations ?? 0,
  }));
  const sales = { reservations: 0, bookingAmount: 0, paidAmount: 0, cancelledAmount: 0 };
  for (const row of reservationRows) {
    sales.reservations += row.reservations;
    sales.bookingAmount += row.bookingAmount;
    sales.paidAmount += row.paidAmount;
    sales.cancelledAmount += row.cancelledAmount;
  }
  const posted = { slots: 0, windows: 0 };
  for (const day of daily) {
    posted.slots += day.slots;
    posted.windows += day.windows;
  }
  return { sales, posted, daily };
}

/** 기간 안에 [예약하기]로 시작한 홀딩(X-305). 아직 진행 중인 홀딩은 결과를 몰라서 뺀다 */
async function readHolds(
  db: DbReader,
  period: PlatformMetricsPeriod,
): Promise<PlatformMetrics['holds']> {
  const [row] = await db
    .select({
      total: count(),
      paid: sql<number>`count(*) filter (where ${eq(slotHoldLogs.endReason, 'paid')})`.mapWith(
        Number,
      ),
    })
    .from(slotHoldLogs)
    .where(
      and(
        happenedIn(slotHoldLogs.startedAt, period),
        or(isNotNull(slotHoldLogs.endedAt), lte(slotHoldLogs.expiresAt, period.now)),
      ),
    );
  return row;
}

/** 확정된 적 있는 예약과 그중 취소된 예약(취소한 쪽마다). 시작 전에 무효로 한 예약(A-108)은 운영자 취소로 남는다 */
async function readCancellations(
  db: DbReader,
  period: PlatformMetricsPeriod,
): Promise<PlatformMetrics['cancellations']> {
  const [rows, [auto]] = await Promise.all([
    db
      .select({ actor: reservations.cancelActor, reservations: count() })
      .from(reservations)
      .innerJoin(slots, eq(slots.id, reservations.slotId))
      .where(inPeriod(slots, period))
      .groupBy(reservations.cancelActor),
    db
      .select({ orders: count() })
      .from(orders)
      .innerJoin(slots, eq(slots.id, orders.slotId))
      .where(and(inPeriod(slots, period), eq(orders.status, 'auto_cancelled'))),
  ]);
  const byActor = Object.fromEntries(
    CANCEL_ACTORS.map((actor) => [
      actor,
      rows.find((row) => row.actor === actor)?.reservations ?? 0,
    ]),
  ) as Record<CancelActor, number>;
  return {
    confirmed: rows.reduce((sum, row) => sum + row.reservations, 0),
    byActor,
    autoCancelled: auto.orders,
  };
}

/** 별점(C-508). 나중에 노쇼로 처리된 예약의 별점은 지우지 않고 여기서 뺀다. 🟡 무효(A-108)도 뺀다 */
async function readRatings(
  db: DbReader,
  period: PlatformMetricsPeriod,
): Promise<PlatformMetrics['ratings']> {
  const [row] = await db
    .select({
      total: sql<number>`coalesce(sum(${reservationRatings.score}), 0)`.mapWith(Number),
      count: count(),
    })
    .from(reservationRatings)
    .innerJoin(reservations, eq(reservations.id, reservationRatings.reservationId))
    .innerJoin(slots, eq(slots.id, reservations.slotId))
    .where(
      and(
        inPeriod(slots, period),
        // 방문 처리 전에 남긴 별점도 센다(방문 결과가 아직 비어 있다)
        sql`${reservations.visitResult} is distinct from 'no_show'`,
        isNull(reservations.voidedAt),
      ),
    );
  return row;
}

/** 🟡 활성 샵: 기간 안에 한 시술이나 시간대 매물을 하나라도 게시한 샵. 지금 탈퇴했거나 멈춘 샵도 그때 활동했으면 센다 */
async function readActiveShops(db: DbReader, period: PlatformMetricsPeriod): Promise<number> {
  const [row] = await db
    .select({ shops: count() })
    .from(shops)
    .where(
      or(
        exists(
          db
            .select({ id: slots.id })
            .from(slots)
            .where(
              and(
                eq(slots.shopId, shops.id),
                happenedIn(slots.publishAt, period),
                isNull(slots.windowId),
                wasPublished(slots),
              ),
            ),
        ),
        exists(
          db
            .select({ id: slotWindows.id })
            .from(slotWindows)
            .where(
              and(
                eq(slotWindows.shopId, shops.id),
                happenedIn(slotWindows.publishAt, period),
                wasPublished(slotWindows),
              ),
            ),
        ),
      ),
    );
  return row.shops;
}

/**
 * 🟡 노출 시간: 한 시술 매물이 게시된 때부터 예약·마감·예약 마감(시작 20분 전) 중 가장 이른 때까지.
 * 시간대 매물은 한 칸이 예약돼도 계속 보여서 넣지 않는다. 다른 손님이 홀딩한 동안도 목록에 보이므로 빼지 않는다
 */
async function readExposure(
  db: DbReader,
  period: PlatformMetricsPeriod,
): Promise<PlatformMetrics['exposure']> {
  const bookingClosesAt = sql`${slots.startAt} - make_interval(mins => ${BOOKING_CLOSE_MINUTES}::int)`;
  // least는 비어 있는 값을 건너뛴다
  const hiddenAt = sql`least(${reservations.createdAt}, ${slots.closedAt}, ${bookingClosesAt})`;
  const seconds = sql`greatest(extract(epoch from ${hiddenAt} - ${slots.publishAt}), 0)`;
  const [row] = await db
    .select({
      slots: count(),
      minutes: sql<number>`coalesce(round(sum(${seconds}) / 60), 0)`.mapWith(Number),
    })
    .from(slots)
    .leftJoin(reservations, eq(reservations.slotId, slots.id))
    .where(and(inPeriod(slots, period), isNull(slots.windowId), wasPublished(slots)));
  return row;
}

/**
 * 재이용률: 첫 예약 뒤 REUSE_DAYS 안에 다시 예약한 고객. 취소된 예약은 세지 않고, 같은 사람의 여러 계정은 한 사람이다.
 * 🟡 60일이 다 지나야 결과를 알 수 있어서, 그 60일이 기간 안에 끝나는(첫 예약이 기간보다 60일 이른) 고객만 센다.
 * sameShop은 샵마다 따로 본다: 그 샵 첫 예약과 그 샵을 다시 예약한 것
 */
async function readReuse(
  db: DbReader,
  period: PlatformMetricsPeriod,
  scope: 'platform' | 'sameShop',
): Promise<PlatformMetrics['reuse']['platform']> {
  const reuseMs = REUSE_DAYS * DAY_MS;
  const cohort = {
    from: new Date(period.from.getTime() - reuseMs).toISOString(),
    to: new Date(period.to.getTime() - reuseMs).toISOString(),
  };
  const group =
    scope === 'sameShop' ? sql`${slots.shopId}, ${samePersonKey}` : sql`${samePersonKey}`;
  const history = db
    .select({
      shopId: sql<string>`${slots.shopId}`.as('reuse_shop_id'),
      person: samePersonKey.as('person'),
      bookedAt: sql`${reservations.createdAt}`.as('booked_at'),
      firstAt: sql`min(${reservations.createdAt}) over (partition by ${group})`.as('first_at'),
      turn: sql<number>`row_number() over (partition by ${group} order by ${reservations.createdAt}, ${reservations.id})`.as(
        'turn',
      ),
    })
    .from(reservations)
    .innerJoin(slots, eq(slots.id, reservations.slotId))
    .innerJoin(customers, eq(customers.id, reservations.customerId))
    .innerJoin(profiles, eq(profiles.id, customers.userId))
    .where(inArray(reservations.status, [...VISITED_RESERVATION_STATUSES]))
    .as('history');
  const who =
    scope === 'sameShop' ? sql`(${history.shopId}, ${history.person})` : sql`${history.person}`;
  const isReturn = sql`${history.turn} > 1 and ${history.bookedAt} <= ${history.firstAt} + make_interval(days => ${REUSE_DAYS}::int)`;
  const [row] = await db
    .select({
      customers: countDistinct(who),
      returned: sql<number>`count(distinct ${who}) filter (where ${isReturn})`.mapWith(Number),
    })
    .from(history)
    .where(
      and(
        sql`${history.firstAt} >= ${cohort.from}::timestamptz`,
        sql`${history.firstAt} < ${cohort.to}::timestamptz`,
      ),
    );
  return row;
}
