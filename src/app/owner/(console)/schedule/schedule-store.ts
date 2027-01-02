// 원장님 예약 현황 캘린더 조회 (DB, S-402). 이 화면에서만 쓰는 서버 코드라 화면 폴더에 둔다.
// 모든 조회는 shopId로 그 샵 것만 본다. 예약만 읽어서 손님이 결제 중인 시간대 칸처럼 아직 예약이 아닌 것은 없다(WINDOW-08).
// 예약자는 이름만 읽는다(연락처는 예약 상세 O11).

import 'server-only';

import { and, asc, eq, gte, lt } from 'drizzle-orm';

import { getDb } from '@/db';
import type { ReservationStatus, VisitResult } from '@/db/schema';
import { customers, orders, reservations, shops, slots } from '@/db/schema';
import type { BusinessHours } from '@/db/schema/shops';
import { ownDesignerCondition } from '@/server/auth';
import { bookingAmountOf } from '@/server/payments/amount';
import { orderBookerName } from '@/server/payments/booker';

import { bookerName, chosenOptionLines, reservationView } from '../reservations/reservation-detail';
import type { ShopScope } from '../shop-scope';
import { isScheduleState, type ScheduleBooking } from './schedule';

type Db = Pick<ReturnType<typeof getDb>, 'select'>;

/** 그 샵의 영업시간(세로 범위를 정할 때). 샵이 없으면 빈 목록 */
export async function selectScheduleHours(db: Db, shopId: string): Promise<BusinessHours> {
  const [shop] = await db
    .select({ businessHours: shops.businessHours })
    .from(shops)
    .where(eq(shops.id, shopId));
  return shop?.businessHours ?? [];
}

/**
 * [from, to)에 시작하는 그 샵 예약(시작 시각 순서). 할 서비스와 끝낸 서비스만 있고 취소·노쇼는 빠진다(isScheduleState, 12/21 회의).
 * 상태는 지금(now) 기준으로 계산한다. 디자이너는 자기 디자이너의 예약만 본다(S-415)
 */
export async function selectScheduleBookings(
  db: Db,
  scope: ShopScope,
  { from, to, now }: { from: Date; to: Date; now: Date },
): Promise<ScheduleBooking[]> {
  const rows = await db
    .select({
      id: reservations.id,
      code: reservations.code,
      status: reservations.status,
      visitResult: reservations.visitResult,
      skippedOptionIds: reservations.skippedOptionIds,
      skippedOptionsAmount: reservations.skippedOptionsAmount,
      startAt: slots.startAt,
      endAt: slots.endAt,
      menuName: slots.menuName,
      designerName: slots.designerName,
      salePrice: slots.salePrice,
      chosenOptions: orders.extraOptions,
      optionsAmount: orders.optionsAmount,
      customerName: orderBookerName,
    })
    .from(reservations)
    .innerJoin(slots, eq(slots.id, reservations.slotId))
    .innerJoin(orders, eq(orders.id, reservations.orderId))
    .innerJoin(customers, eq(customers.id, reservations.customerId))
    .where(
      and(
        eq(slots.shopId, scope.shopId),
        ownDesignerCondition(scope, slots.designerId),
        gte(slots.startAt, from),
        lt(slots.startAt, to),
      ),
    )
    .orderBy(asc(slots.startAt), asc(slots.endAt));

  return rows.flatMap((row) => {
    const state = reservationView(
      {
        // 두 값은 DB 제약(reservations_*_check)으로 정해진 값만 들어간다
        status: row.status as ReservationStatus,
        visitResult: row.visitResult as VisitResult | null,
        startAt: row.startAt,
      },
      now,
    );
    if (!isScheduleState(state)) return [];
    return [
      {
        id: row.id,
        startAt: row.startAt.toISOString(),
        endAt: row.endAt.toISOString(),
        state,
        code: row.code,
        customerName: bookerName(row.customerName),
        menuName: row.menuName,
        designerName: row.designerName,
        options: chosenOptionLines(row.chosenOptions, row.skippedOptionIds)
          .filter((option) => !option.skipped)
          .map((option) => option.name),
        amount: bookingAmountOf(row),
      },
    ];
  });
}
