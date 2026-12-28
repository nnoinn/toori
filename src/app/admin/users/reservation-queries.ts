// 운영자 고객 상세의 '예약' 칸 읽기(A-102, #1023 운-1). 서버에서만 부른다. 읽기만 한다.
// 화면(page)이 ensureAdminPage()로 관리자를 확인한 뒤 부른다

import 'server-only';

import { count, desc, eq } from 'drizzle-orm';

import type { getDb } from '@/db';
import {
  orders,
  type ReservationStatus,
  reservations,
  shops,
  slots,
  type VisitResult,
} from '@/db/schema';

import { ADMIN_PAGE_SIZE, type PageResult, toPage } from '../lookup';

type DbReader = Pick<ReturnType<typeof getDb>, 'select'>;

export type CustomerReservationRow = {
  reservationId: string;
  code: string;
  status: ReservationStatus;
  visitResult: VisitResult | null;
  shopName: string;
  menuName: string;
  startAt: Date;
  amount: number;
};

/** 한 고객의 예약. 시작 시각이 늦은 것부터 한 쪽(20줄)씩 */
export async function selectCustomerReservations(
  db: DbReader,
  customerId: string,
  requestedPage: number,
): Promise<PageResult<CustomerReservationRow>> {
  const mine = eq(reservations.customerId, customerId);
  const [{ total }] = await db.select({ total: count() }).from(reservations).where(mine);
  const { page, pageCount, offset } = toPage(total, requestedPage);
  const rows = await db
    .select({
      reservationId: reservations.id,
      code: reservations.code,
      status: reservations.status,
      visitResult: reservations.visitResult,
      shopName: shops.name,
      menuName: slots.menuName,
      startAt: slots.startAt,
      amount: orders.amount,
    })
    .from(reservations)
    .innerJoin(slots, eq(slots.id, reservations.slotId))
    .innerJoin(shops, eq(shops.id, slots.shopId))
    .innerJoin(orders, eq(orders.id, reservations.orderId))
    .where(mine)
    // 시작 시각이 같아도(취소하고 다시 예약) 쪽을 넘길 때 겹치거나 빠지지 않게 아이디까지 본다
    .orderBy(desc(slots.startAt), desc(reservations.id))
    .limit(ADMIN_PAGE_SIZE)
    .offset(offset);
  return {
    // DB의 check 제약이 정해 둔 값만 허용한다
    rows: rows.map((row) => ({
      ...row,
      status: row.status as ReservationStatus,
      visitResult: row.visitResult as VisitResult | null,
    })),
    total,
    page,
    pageCount,
  };
}
