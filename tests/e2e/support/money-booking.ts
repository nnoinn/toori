// E2E 도우미: 운영자 화면에서 돈이 움직이는 일(무효, 대신 취소, 이의제기, 옵션 환불, 다시 시도)을 볼 예약 한 건.
// 매물이 없는 시드 원장님 L(샘플 헤어 정왕, 시흥시라 고객 화면에 안 나온다)의 샵에 시드 손님 B의 예약을 직접 넣고,
// 같은 결제를 가짜 포트원에도 넣는다. 시드 주문(seed_)은 포트원을 부르지 않아서 돌려준 금액을 볼 수 없기 때문이다.

import { expect } from '@playwright/test';

import { bookingRows, insertBookings } from '../../../scripts/dev-db.mjs';
import { addFakePayment } from './portone';
import { ownerShopId, withDb } from './seed';

const OWNER_EMAIL = 'owner-l@seed.test';
const CUSTOMER_EMAIL = 'customer-b@seed.test';
const ADMIN_EMAIL = 'admin-a@seed.test';
const PAYMENT_PREFIX = 'e2e_admin_money_';
const MINUTE_MS = 60 * 1000;
const SERVICE_MINUTES = 60;
const DISCOUNT_RATE = 30;

export type BookedOption = { id: string; name: string; amount: number };

export type MoneyBooking = {
  id: string;
  code: string;
  orderId: string;
  slotId: string;
  shopId: string;
  paymentId: string;
  /** 판매가 */
  salePrice: number;
  /** 손님이 실제로 낸 돈(판매가 + 옵션 − 쿠폰) */
  paid: number;
  couponId: string | null;
  startAt: Date;
};

export type MoneyBookingInput = {
  /** 지금부터 시작까지 몇 분. 이미 시작했으면 음수 */
  startsIn: number;
  /** 방문·노쇼 처리한 예약이면 그 결과. 비우면 처리 전(예정)이다 */
  visit?: 'visited' | 'no_show';
  options?: readonly BookedOption[];
  /** 쓴 쿠폰 금액 */
  coupon?: number;
};

/** 결제까지 끝난 손님 B의 예약 한 건을 넣는다. 끝나면 removeMoneyBookings로 지운다 */
export async function addMoneyBooking({
  startsIn,
  visit,
  options = [],
  coupon = 0,
}: MoneyBookingInput): Promise<MoneyBooking> {
  const booking = await withDb(async (sql) => {
    const [shop] = await sql<
      {
        id: string;
        ownerUserId: string;
        customerId: string;
        menuId: string;
        menuName: string;
        serviceType: string;
        listPrice: number;
      }[]
    >`
      select s.id, o.user_id as "ownerUserId", m.id as "menuId", m.name as "menuName",
        m.service_type as "serviceType", m.list_price as "listPrice",
        (select c.id from customers c join auth.users u on u.id = c.user_id
          where u.email = ${CUSTOMER_EMAIL}) as "customerId"
      from shops s
      join owners o on o.id = s.owner_id
      join menus m on m.shop_id = s.id and m.hidden_at is null
      where s.id = (${ownerShopId(sql, OWNER_EMAIL)})
      order by m.sort_order limit 1`;
    expect(shop?.customerId, '시드 원장님 L의 샵·메뉴와 고객 B').toBeTruthy();

    const now = new Date();
    const startAt = new Date(now.getTime() + startsIn * MINUTE_MS);
    const slot = {
      id: crypto.randomUUID(),
      shop_id: shop.id,
      menu_id: shop.menuId,
      service_type: shop.serviceType,
      menu_name: shop.menuName,
      list_price: shop.listPrice,
      duration_minutes: SERVICE_MINUTES,
      discount_rate: DISCOUNT_RATE,
      sale_price: Math.floor((shop.listPrice * (100 - DISCOUNT_RATE)) / 100),
      new_customer_only: false,
      start_at: startAt,
      end_at: new Date(startAt.getTime() + SERVICE_MINUTES * MINUTE_MS),
      publish_at: new Date(startAt.getTime() - 48 * 60 * MINUTE_MS),
      status: visit ? 'completed' : 'reserved',
      created_by: shop.ownerUserId,
    };
    await sql`insert into slots ${sql(slot)}`;
    const rows = bookingRows({
      slot,
      customerId: shop.customerId,
      recordedBy: shop.ownerUserId,
      now,
      visit,
      paymentPrefix: PAYMENT_PREFIX,
      policyVersion: 'e2e',
    });
    await insertBookings(sql, [rows]);

    const optionsAmount = options.reduce((sum, option) => sum + option.amount, 0);
    const paid = slot.sale_price + optionsAmount - coupon;
    let couponId: string | null = null;
    if (coupon > 0) {
      const [row] = await sql<{ id: string }[]>`
        insert into coupons (customer_id, amount, reason, issued_at, expires_at, used_order_id, used_at)
        values (${shop.customerId}, ${coupon}, 'owner_fault_compensation', now() - interval '10 days',
          now() + interval '80 days', ${rows.order.id}, ${rows.order.paid_at})
        returning id`;
      couponId = row.id;
    }
    await sql`
      update orders
      set extra_options = ${sql.json([...options])}, options_amount = ${optionsAmount},
        coupon_id = ${couponId}, coupon_amount = ${coupon}, amount = ${paid}
      where id = ${rows.order.id}`;
    return {
      id: rows.reservation.id,
      code: rows.reservation.code,
      orderId: rows.order.id,
      slotId: slot.id,
      shopId: shop.id,
      paymentId: rows.order.payment_id,
      salePrice: slot.sale_price,
      paid,
      couponId,
      startAt,
    };
  });
  await addFakePayment(booking.paymentId, booking.paid);
  return booking;
}

/**
 * addMoneyBooking으로 넣은 예약과 그 뒤 생긴 기록을 모두 지운다. 샵 L은 매물이 없어야 하는 다른 테스트도 써서 남기지 않는다.
 * 운영자 처리 기록과 샵 작업 기록은 DB가 지우지 못하게 막아서 남는다(예약 id만 적혀 있고 다른 테스트는 세지 않는다)
 */
export async function removeMoneyBookings() {
  await withDb(async (sql) => {
    const rows = await sql<{ orderId: string; slotId: string; reservationId: string }[]>`
      select o.id as "orderId", o.slot_id as "slotId", r.id as "reservationId"
      from orders o join reservations r on r.order_id = o.id
      where o.payment_id like ${`${PAYMENT_PREFIX}%`}`;
    if (rows.length === 0) return;
    const orders = rows.map((row) => row.orderId);
    const slots = rows.map((row) => row.slotId);
    const reservations = rows.map((row) => row.reservationId);
    const requests = await sql<{ id: string }[]>`
      select id from option_refund_requests where reservation_id in ${sql(reservations)}
      union all
      select id from agreed_cancel_requests where reservation_id in ${sql(reservations)}`;

    for (const id of [...reservations, ...slots, ...requests.map((request) => request.id)]) {
      await sql`delete from notifications where dedupe_key like ${`%${id}%`}`;
    }
    await sql`delete from refunds where order_id in ${sql(orders)}`;
    await sql`delete from option_refund_requests where reservation_id in ${sql(reservations)}`;
    await sql`delete from agreed_cancel_requests where reservation_id in ${sql(reservations)}`;
    await sql`delete from disputes where reservation_id in ${sql(reservations)}`;
    await sql`delete from owner_penalties where reservation_id in ${sql(reservations)}`;
    await sql`delete from settlement_items where order_id in ${sql(orders)}`;
    await sql`delete from settlements where payout_ref like ${`${PAYMENT_PREFIX}%`}`;
    await sql`delete from coupons where source_reservation_id in ${sql(reservations)}`;
    const used = await sql<{ id: string }[]>`
      select coupon_id as id from orders where id in ${sql(orders)} and coupon_id is not null`;
    await sql`update orders set coupon_id = null where id in ${sql(orders)}`;
    if (used.length > 0) {
      await sql`delete from coupons where id in ${sql(used.map((coupon) => coupon.id))}`;
    }
    await sql`delete from reservations where id in ${sql(reservations)}`;
    await sql`delete from orders where id in ${sql(orders)}`;
    await sql`delete from slots where id in ${sql(slots)}`;
  });
}

/** 방문 처리 때 뺀 옵션을 이미 돌려준 것으로 만든다(DB만. 가짜 포트원은 refundInFakePortOne으로 따로 돌려준다) */
export async function markOptionRefunded(booking: MoneyBooking, option: BookedOption) {
  await withDb(async (sql) => {
    await sql`
      update reservations
      set skipped_option_ids = array[${option.id}]::text[], skipped_options_amount = ${option.amount}
      where id = ${booking.id}`;
    await sql`
      insert into refunds (order_id, reservation_id, reason, status, penalty_rate, refund_amount,
        penalty_amount, processed_at)
      values (${booking.orderId}, ${booking.id}, 'option_skipped', 'done', 0, ${option.amount}, 0,
        now() - interval '30 minutes')`;
  });
}

/** 이 예약을 정산서 한 장에 묶는다(지급 전). 묶인 예약은 무효로 할 수 없다 */
export async function bundleIntoSettlement(booking: MoneyBooking) {
  await withDb(async (sql) => {
    const settlementId = crypto.randomUUID();
    const day = new Date().toISOString().slice(0, 10);
    await sql`insert into settlements ${sql({
      id: settlementId,
      shop_id: booking.shopId,
      period_start: day,
      period_end: day,
      item_count: 1,
      total_base_amount: booking.salePrice,
      total_fee_amount: 0,
      penalty_deducted: 0,
      payout_amount: booking.salePrice,
      status: 'pending',
      payout_ref: `${PAYMENT_PREFIX}${settlementId}`,
    })}`;
    await sql`insert into settlement_items ${sql({
      shop_id: booking.shopId,
      order_id: booking.orderId,
      kind: 'sale',
      base_amount: booking.salePrice,
      fee_rate: 0,
      fee_amount: 0,
      fee_vat: 0,
      payment_fee_rate: 0,
      payment_fee: 0,
      payment_fee_vat: 0,
      payout_amount: booking.salePrice,
      coupon_amount: 0,
      settlement_id: settlementId,
    })}`;
  });
}

/** 원장님이 방금 합의 후 취소를 요청해 손님의 답을 기다리는 상태로 만든다 */
export async function addAgreedCancelRequest(booking: MoneyBooking) {
  await withDb(
    (sql) => sql`
      insert into agreed_cancel_requests (reservation_id, requested_by, reason, status, requested_at, expires_at)
      select ${booking.id}, o.user_id, 'style_mismatch', 'requested', now() - interval '5 minutes',
        now() + interval '23 hours 55 minutes'
      from shops s join owners o on o.id = s.owner_id where s.id = ${booking.shopId}`,
  );
}

/** 손님이 시작 전에 직접 취소한 예약으로 만든다(DB만. 환불은 넣지 않는다) */
export async function markCancelledByCustomer(booking: MoneyBooking) {
  await withDb(async (sql) => {
    await sql`
      update reservations
      set status = 'cancelled', cancel_actor = 'customer', cancelled_at = now() - interval '4 hours',
        hours_before_start_at_cancel = 1
      where id = ${booking.id}`;
    await sql`update slots set status = 'cancelled' where id = ${booking.slotId}`;
  });
}

/**
 * 운영자가 10분 전에 [원장님 사정 취소로 바꿈]을 눌렀는데 환불 결과가 저장되지 않은 상태로 만든다.
 * 30분이 지나기 전이라 정리 작업이 아직 끝내지 않는다
 */
export async function addStuckOwnerFaultChange(booking: MoneyBooking, disputeId: string) {
  await withDb(async (sql) => {
    await sql`
      insert into refunds (order_id, reservation_id, reason, status, penalty_rate, refund_amount,
        penalty_amount, created_at)
      values (${booking.orderId}, ${booking.id}, 'owner_fault', 'requested', 0, ${booking.paid}, 0,
        now() - interval '10 minutes')`;
    await sql`
      insert into admin_actions (admin_id, action, target_type, target_id, memo)
      select id, 'dispute.owner_fault_cancel', 'dispute', ${disputeId}, '처음 적은 메모'
      from auth.users where email = ${ADMIN_EMAIL}`;
  });
}

/** 확인 중인 이의제기를 넣는다. app은 손님이 직접 접수한 것, kakao는 운영자가 등록한 것 */
export async function addDispute(
  booking: MoneyBooking,
  { channel, type }: { channel: 'app' | 'kakao'; type: 'no_show' | 'after_start' },
): Promise<string> {
  return withDb(async (sql) => {
    const [row] = await sql<{ id: string }[]>`
      insert into disputes (reservation_id, type, content, status, channel, received_at, registered_by)
      values (${booking.id}, ${type}, '화면 시험으로 넣은 이의제기예요', 'open', ${channel},
        now() - interval '10 minutes',
        ${channel === 'kakao' ? sql`(select id from auth.users where email = ${ADMIN_EMAIL})` : null})
      returning id`;
    return row.id;
  });
}

/** 원장님이 24시간 안에 답하지 않아 운영자에게 넘어온 옵션 환불 신청을 넣는다 */
export async function addEscalatedOptionRequest(
  booking: MoneyBooking,
  options: readonly BookedOption[],
): Promise<string> {
  return withDb(async (sql) => {
    const [request] = await sql<{ id: string }[]>`
      insert into option_refund_requests (reservation_id, status, requested_at, answer_due_at, escalated_at)
      values (${booking.id}, 'admin_review', now() - interval '25 hours', now() - interval '1 hour',
        now() - interval '1 hour')
      returning id`;
    for (const option of options) {
      await sql`
        insert into option_refund_request_items (request_id, option_id)
        values (${request.id}, ${option.id})`;
    }
    return request.id;
  });
}

/** 손님이 40분 전에 취소했는데 환불 결과가 저장되지 않아 멈춘 취소를 넣는다. 30분이 지나면 '결제·환불 확인'에 나온다 */
export async function addStuckCustomerCancel(
  booking: MoneyBooking,
  { refundAmount, penaltyRate }: { refundAmount: number; penaltyRate: number },
) {
  await withDb(
    (sql) => sql`
      insert into refunds (order_id, reservation_id, reason, status, band, penalty_rate, refund_amount,
        penalty_amount, created_at)
      values (${booking.orderId}, ${booking.id}, 'customer_cancel', 'requested', 'over_24h', ${penaltyRate},
        ${refundAmount}, ${booking.paid - refundAmount}, now() - interval '40 minutes')`,
  );
}

/** 예약의 지금 상태와 돈 기록. 화면에서 누른 뒤 저장된 것을 본다 */
export async function moneyState(booking: MoneyBooking) {
  return withDb(async (sql) => {
    const [reservation] = await sql<
      {
        status: string;
        visitResult: string | null;
        voided: boolean;
        cancelActor: string | null;
      }[]
    >`
      select status, visit_result as "visitResult", voided_at is not null as voided,
        cancel_actor as "cancelActor"
      from reservations where id = ${booking.id}`;
    const refunds = await sql<{ reason: string; status: string; amount: number }[]>`
      select reason, status, refund_amount as amount from refunds
      where order_id = ${booking.orderId} order by created_at`;
    return { ...reservation, refunds: refunds.map((refund) => ({ ...refund })) };
  });
}

/** 이 예약·신청 때문에 간 알림의 받는 쪽('customer'·'owner')과 본문 */
export async function alertsAbout(id: string) {
  return withDb(async (sql) => {
    const rows = await sql<{ to: string; event: string; body: string }[]>`
      select account_type as "to", event, payload->>'body' as body from notifications
      where dedupe_key like ${`%${id}%`} order by account_type, event`;
    return rows.map((row) => ({ ...row }));
  });
}

/** 운영자 처리 기록에 남은 한 일과 메모 */
export async function adminActionsOn(targetId: string) {
  return withDb(async (sql) => {
    const rows = await sql<{ action: string; memo: string | null }[]>`
      select action, memo from admin_actions where target_id = ${targetId} order by created_at`;
    return rows.map((row) => ({ ...row }));
  });
}
