// 저장은 됐는데 보내지 못한 예약 확정·취소 알림 찾기 (#1023 서-13). 서버에서만 부른다. 보내기는 missed-booking-alerts.ts가 한다.
// 알림은 저장이 끝난 뒤에 보내서, 그사이 서버가 멈추면 알림함에도 남지 않는다. 그래서 예약·환불 기록과 알림 기록을 맞춰 본다.

import 'server-only';

import {
  and,
  asc,
  eq,
  exists,
  gt,
  inArray,
  isNull,
  lte,
  ne,
  notExists,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';

import type { getDb } from '@/db';
import {
  coupons,
  customers,
  disputes,
  notifications,
  orders,
  owners,
  refunds,
  reservations,
  shopActions,
  shopMembers,
  shops,
  slots,
} from '@/db/schema';

import type { CancelledBy } from './alerts';
import {
  BOOKING_EVENTS,
  bookingAlertKey,
  type BookingEvent,
  SHOP_CANCEL_EVENTS,
  SHOP_CANCEL_ROLES,
} from './booking-alert-keys';
import { changedToOwnerFault } from './dispute-cancel-store';
import { startedInShop } from './shop-cancel-store';

type DbReader = Pick<ReturnType<typeof getDb>, 'select'>;

/** 빠진 알림 하나. 다시 보낼 때 필요한 값을 같이 담는다 */
export type MissedBookingAlert =
  | { kind: 'confirmed'; reservationId: string }
  | { kind: 'cancelled'; reservationId: string; by: CancelledBy }
  | { kind: 'owner_fault'; reservationId: string; couponReturned: boolean }
  | { kind: 'agreed_cancel'; reservationId: string }
  | { kind: 'voided'; reservationId: string; refundAmount: number; couponReturned: boolean }
  | { kind: 'auto_cancelled'; orderId: string };

/** 이 계정에 이 알림이 남아 있지 않다. id는 예약(자동 취소는 주문) id다 */
function notAlerted(
  db: DbReader,
  event: BookingEvent,
  to: 'customer' | 'owner',
  id: AnyPgColumn,
  userId: AnyPgColumn,
): SQL {
  return notExists(
    db
      .select({ one: sql`1` })
      .from(notifications)
      .where(
        and(
          eq(notifications.dedupeKey, sql`${bookingAlertKey(event, to, '')} || ${id}::text`),
          eq(notifications.userId, userId),
          eq(notifications.accountType, to),
        ),
      ),
  );
}

/** 손님에게 갈 알림이 빠졌다. 그사이 탈퇴한 손님은 뺀다 */
function customerMissed(
  db: DbReader,
  event: BookingEvent,
  id: AnyPgColumn = reservations.id,
): SQL | undefined {
  return and(
    isNull(customers.withdrawnAt),
    notAlerted(db, event, 'customer', id, customers.userId),
  );
}

/**
 * 샵에 갈 알림이 빠졌다: 원장님이나, 그 일이 있기 전부터 있던 그 매물의 디자이너가 받지 못했다.
 * 매니저만 빠진 것은 찾지 않는다. 언제 매니저가 됐는지 기록이 없어서, 방금 매니저가 된 사람에게 지난 알림이 한꺼번에 갈 수 있다.
 * 원장님이나 디자이너가 빠져서 다시 보낼 때는 매니저도 받는다(받는 사람은 notifyShop이 고른다).
 * exceptOwnerId는 그 일을 한 사람이라 원래 받지 않는 계정이다
 */
function shopMissed(
  db: DbReader,
  event: BookingEvent,
  happenedAt: AnyPgColumn,
  exceptOwnerId?: AnyPgColumn,
): SQL {
  const designer = db
    .select({ ownerId: shopMembers.ownerId })
    .from(shopMembers)
    .where(
      and(
        eq(shopMembers.shopId, shops.id),
        eq(shopMembers.role, 'staff'),
        eq(shopMembers.designerId, slots.designerId),
        isNull(shopMembers.endedAt),
        lte(shopMembers.joinedAt, happenedAt),
      ),
    );
  return exists(
    db
      .select({ one: sql`1` })
      .from(owners)
      .where(
        and(
          or(
            eq(owners.id, shops.ownerId),
            and(inArray(owners.id, designer), isNull(owners.withdrawnAt)),
          ),
          exceptOwnerId ? ne(owners.id, exceptOwnerId) : undefined,
          notAlerted(db, event, 'owner', reservations.id, owners.userId),
        ),
      ),
  );
}

/** 원장님이나 매니저가 한 원장님 사정 취소인데 샵에 갈 알림이 빠졌다. 취소한 사람 자신은 받지 않는다(MEMBER-23) */
function shopCancelMissed(db: DbReader): SQL {
  return exists(
    db
      .select({ one: sql`1` })
      .from(shopActions)
      .where(
        and(
          startedInShop(shops.id),
          or(
            ...SHOP_CANCEL_ROLES.map((role) =>
              and(
                eq(shopActions.actorRole, role),
                shopMissed(
                  db,
                  SHOP_CANCEL_EVENTS[role],
                  refunds.processedAt,
                  shopActions.actorOwnerId,
                ),
              ),
            ),
          ),
        ),
      ),
  );
}

/** 이의제기로 시작한 뒤에 바뀐 원장님 사정 취소인데 샵에 갈 알림이 빠졌다(A-104) */
function disputeCancelMissed(db: DbReader): SQL {
  return exists(
    db
      .select({ one: sql`1` })
      .from(disputes)
      .where(
        and(
          changedToOwnerFault(reservations.id),
          shopMissed(db, BOOKING_EVENTS.ownerFaultCancelledByDispute, refunds.processedAt),
        ),
      ),
  );
}

/** 손님이 이 주문에 쓴 쿠폰을 돌려받았는지. 돌려주면 쿠폰의 쓴 주문이 비워진다(그 뒤 다른 주문에 썼을 수도 있다) */
const couponReturned = sql<boolean>`(${orders.couponId} is not null and ${coupons.usedOrderId} is distinct from ${orders.id})`;

/**
 * after보다 늦게, until까지 끝난 확정·취소 중 알림이 빠진 것 모두. 종류마다 오래된 것부터.
 * - 확정: 아직 예정인 예약만. 그사이 취소됐으면 취소 알림만 보낸다
 * - 취소·무효·자동 취소: 환불이 끝난 시각을 본다(손님이 취소를 누른 시각보다 늦을 수 있다)
 */
export async function readMissedBookingAlerts(
  db: DbReader,
  { after, until }: { after: Date; until: Date },
): Promise<MissedBookingAlert[]> {
  const between = (column: AnyPgColumn) => and(gt(column, after), lte(column, until));
  const shopMissedCancel = (event: BookingEvent) => shopMissed(db, event, refunds.processedAt);

  const [confirmed, cancelled, voided, autoCancelled] = await Promise.all([
    db
      .select({ reservationId: reservations.id })
      .from(reservations)
      .innerJoin(slots, eq(slots.id, reservations.slotId))
      .innerJoin(shops, eq(shops.id, slots.shopId))
      .innerJoin(customers, eq(customers.id, reservations.customerId))
      .where(
        and(
          eq(reservations.status, 'confirmed'),
          between(reservations.createdAt),
          or(
            customerMissed(db, BOOKING_EVENTS.confirmed),
            shopMissed(db, BOOKING_EVENTS.confirmed, reservations.createdAt),
          ),
        ),
      )
      .orderBy(asc(reservations.createdAt)),
    db
      .select({ reservationId: reservations.id, reason: refunds.reason, couponReturned })
      .from(refunds)
      .innerJoin(reservations, eq(reservations.id, refunds.reservationId))
      .innerJoin(orders, eq(orders.id, reservations.orderId))
      .leftJoin(coupons, eq(coupons.id, orders.couponId))
      .innerJoin(slots, eq(slots.id, reservations.slotId))
      .innerJoin(shops, eq(shops.id, slots.shopId))
      .innerJoin(customers, eq(customers.id, reservations.customerId))
      .where(
        and(
          eq(refunds.status, 'done'),
          between(refunds.processedAt),
          or(
            and(eq(refunds.reason, 'customer_cancel'), shopMissedCancel(BOOKING_EVENTS.cancelled)),
            and(
              eq(refunds.reason, 'admin_exception'),
              or(
                shopMissedCancel(BOOKING_EVENTS.cancelled),
                customerMissed(db, BOOKING_EVENTS.cancelled),
              ),
            ),
            and(
              eq(refunds.reason, 'owner_fault'),
              or(
                customerMissed(db, BOOKING_EVENTS.ownerFaultCancelled),
                shopCancelMissed(db),
                disputeCancelMissed(db),
              ),
            ),
            and(
              eq(refunds.reason, 'agreed_cancel'),
              shopMissedCancel(BOOKING_EVENTS.agreedCancelled),
            ),
          ),
        ),
      )
      .orderBy(asc(refunds.processedAt)),
    db
      .select({
        reservationId: reservations.id,
        // 돌려줄 돈이 없던 무효에는 환불 기록이 없다
        refundAmount: sql<number>`coalesce(${refunds.refundAmount}, 0)`,
        couponReturned,
      })
      .from(reservations)
      .leftJoin(
        refunds,
        and(
          eq(refunds.reservationId, reservations.id),
          eq(refunds.reason, 'void'),
          eq(refunds.status, 'done'),
        ),
      )
      .innerJoin(orders, eq(orders.id, reservations.orderId))
      .leftJoin(coupons, eq(coupons.id, orders.couponId))
      .innerJoin(slots, eq(slots.id, reservations.slotId))
      .innerJoin(shops, eq(shops.id, slots.shopId))
      .innerJoin(customers, eq(customers.id, reservations.customerId))
      .where(
        and(
          between(reservations.voidedAt),
          or(
            customerMissed(db, BOOKING_EVENTS.voided),
            shopMissed(db, BOOKING_EVENTS.voided, reservations.voidedAt),
          ),
        ),
      )
      .orderBy(asc(reservations.voidedAt)),
    db
      .select({ orderId: orders.id })
      .from(refunds)
      .innerJoin(orders, eq(orders.id, refunds.orderId))
      .innerJoin(customers, eq(customers.id, orders.customerId))
      .where(
        and(
          eq(refunds.reason, 'auto_cancel'),
          eq(refunds.status, 'done'),
          between(refunds.processedAt),
          customerMissed(db, BOOKING_EVENTS.paymentAutoCancelled, orders.id),
        ),
      )
      .orderBy(asc(refunds.processedAt)),
  ]);

  return [
    ...confirmed.map((row) => ({ kind: 'confirmed' as const, ...row })),
    ...cancelled.map(toMissedCancel),
    ...voided.map((row) => ({ kind: 'voided' as const, ...row })),
    ...autoCancelled.map((row) => ({ kind: 'auto_cancelled' as const, ...row })),
  ];
}

function toMissedCancel(row: {
  reservationId: string;
  reason: string;
  couponReturned: boolean;
}): MissedBookingAlert {
  const { reservationId } = row;
  switch (row.reason) {
    case 'owner_fault':
      return { kind: 'owner_fault', reservationId, couponReturned: row.couponReturned };
    case 'agreed_cancel':
      return { kind: 'agreed_cancel', reservationId };
    default:
      return {
        kind: 'cancelled',
        reservationId,
        by: row.reason === 'admin_exception' ? 'admin' : 'customer',
      };
  }
}
