// 결제 확인 저장 (X-201, C-406, W11 ②·W12). 서버에서만 부른다. settlePaidOrder(결제 확인, 웹훅 W13)가 쓴다.
// 포트원에서 결제 완료(PAID)와 금액을 확인한 뒤, 주문·샵·매물 줄을 차례로 잠그고 한 트랜잭션으로 예약을 확정한다.
// 같은 주문을 동시에 두 번 확인해도(새로고침, 웹훅) 주문 줄 잠금 때문에 예약은 하나만 생긴다.

import 'server-only';

import { and, eq, inArray, ne, sql } from 'drizzle-orm';

import type { getDb } from '@/db';
import { violatedConstraint } from '@/lib/db-error';
import { type OrderStatus, orders, refunds, reservations, slots } from '@/db/schema';
import type { FeeGrade } from '@/db/schema/fee-grades';
import { markCouponUsed } from '@/server/coupons/coupon-store';
import { isNewCustomer } from '@/server/customers';
import { grantPartnerIfDue, readShopFeeGrade } from '@/server/fee-grades';
import { HOLD_MINUTES, platformFeeRateAt } from '@/server/policy';
import { closeSameTimeSlots, lockShopRow, sameTimeConflict } from '@/server/slots/same-time';

import { toUnconfirmedCode, type UnconfirmedCode } from './errors';
import { recordHoldEnd } from './hold-log-store';
import {
  newReservationCode,
  RESERVATION_CODE_TAIL_LENGTH,
  reservationCodeTail,
} from './reservation-code';

type Db = ReturnType<typeof getDb>;
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

const MINUTE_MS = 60 * 1000;

export type MyOrder = {
  orderId: string;
  slotId: string;
  /** 실제 결제액(포트원 검증 기준) */
  amount: number;
  status: OrderStatus;
  pgStatus: string | null;
  failureCode: string | null;
  /** 확정된 주문이면 그 예약 */
  reservation: { reservationId: string; reservationCode: string } | null;
};

/** 이 고객의 주문(결제 번호로). 없거나 남의 주문이면 null */
export async function readMyOrder(
  db: Pick<Db, 'select'>,
  paymentId: string,
  customerId: string,
): Promise<MyOrder | null> {
  const [row] = await db
    .select({
      orderId: orders.id,
      customerId: orders.customerId,
      slotId: orders.slotId,
      amount: orders.amount,
      status: orders.status,
      pgStatus: orders.pgStatus,
      failureCode: orders.failureCode,
      reservationId: reservations.id,
      reservationCode: reservations.code,
    })
    .from(orders)
    .leftJoin(reservations, eq(reservations.orderId, orders.id))
    .where(eq(orders.paymentId, paymentId))
    .limit(1);
  if (!row || row.customerId !== customerId) return null;
  return {
    orderId: row.orderId,
    slotId: row.slotId,
    amount: row.amount,
    // DB의 check 제약이 5가지 상태만 허용한다
    status: row.status as OrderStatus,
    pgStatus: row.pgStatus,
    failureCode: row.failureCode,
    reservation:
      row.reservationId && row.reservationCode
        ? { reservationId: row.reservationId, reservationCode: row.reservationCode }
        : null,
  };
}

export type OrderOutcome = {
  /** failed: 결제가 안 됨(실패·취소). paid: 결제는 됐지만 확정하지 못함(이어서 자동 취소) */
  status: Extract<OrderStatus, 'failed' | 'paid'>;
  pgStatus: string;
  payMethod?: string | null;
  paidAt?: Date | null;
  failureCode: string;
  failureMessage?: string | null;
};

/**
 * 결제 대기 주문과 실패로 적힌 주문에만 결과를 기록한다(확정했거나 자동 취소하는 주문은 건드리지 않는다). 기록했으면 true.
 * 실패한 뒤에도 같은 결제 번호로 다시 시도해 결제될 수 있어서, 실패는 끝난 상태로 보지 않는다(#1023 서-5)
 */
export async function recordOrderOutcome(
  db: Pick<Db, 'update'>,
  orderId: string,
  outcome: OrderOutcome,
): Promise<boolean> {
  const updated = await db
    .update(orders)
    .set({
      status: outcome.status,
      pgStatus: outcome.pgStatus,
      payMethod: outcome.payMethod ?? null,
      paidAt: outcome.paidAt ?? null,
      failureCode: outcome.failureCode,
      failureMessage: outcome.failureMessage ?? null,
    })
    .where(and(eq(orders.id, orderId), inArray(orders.status, ['pending', 'failed'])))
    .returning({ id: orders.id });
  return updated.length > 0;
}

export type ConfirmOutcome =
  | { ok: true; reservationId: string; reservationCode: string }
  | { ok: false; code: UnconfirmedCode };

const RESERVATION_CODE_TRIES = 5;

/** 이 고객이 이 매물을 이미 예약했는지(취소한 예약은 뺀다). 두 탭에서 결제한 두 번째 결제를 다른 손님에게 팔린 것과 나눈다 */
async function reservedByCustomer(
  tx: Tx,
  input: { slotId: string; customerId: string },
): Promise<boolean> {
  const [mine] = await tx
    .select({ id: reservations.id })
    .from(reservations)
    .where(
      and(
        eq(reservations.slotId, input.slotId),
        eq(reservations.customerId, input.customerId),
        ne(reservations.status, 'cancelled'),
      ),
    )
    .limit(1);
  return mine !== undefined;
}

/**
 * 결제 완료(PAID)·금액이 확인된 주문을 예약으로 확정한다. 트랜잭션 안에서 부른다.
 * 홀딩한 사람이 이 고객이고, 주문이 지금 홀딩에서 만든 것이고, 결제 시각이 홀딩 만료 전이고, 매물이 아직 안 팔렸고,
 * 지금(now)이 서비스 시작 전일 때만 예약 만들기 + 주문 확정 + 매물 '예약됨' + 홀딩 비우기를 한 번에 한다.
 * 확정할 수 없으면 주문을 '결제 확인'(paid)으로 두고 이유를 기록한다(이어서 autoCancelOrder가 취소한다).
 * 이미 확정된 주문이면 그 예약을 그대로 돌려준다. 실패로 적힌 주문은 결제 대기처럼 처리한다(같은 번호로 다시 시도해 결제됨)
 */
export async function confirmPaidOrder(
  tx: Tx,
  input: {
    orderId: string;
    pgStatus: string;
    payMethod: string | null;
    paidAt: Date;
    /** 결제를 확인한 때. 결제는 제때 했어도 서비스가 시작한 뒤에 알았으면 확정하지 않는다 */
    now: Date;
  },
): Promise<ConfirmOutcome> {
  const [order] = await tx
    .select({
      status: orders.status,
      slotId: orders.slotId,
      customerId: orders.customerId,
      failureCode: orders.failureCode,
      couponId: orders.couponId,
      agreedAt: orders.refundPolicyAgreedAt,
    })
    .from(orders)
    .where(eq(orders.id, input.orderId))
    .for('update');
  if (!order) throw new Error(`주문이 없어요: ${input.orderId}`);

  if (order.status === 'confirmed') {
    const [existing] = await tx
      .select({ reservationId: reservations.id, reservationCode: reservations.code })
      .from(reservations)
      .where(eq(reservations.orderId, input.orderId));
    if (!existing) throw new Error(`확정된 주문에 예약이 없어요: ${input.orderId}`);
    return { ok: true, ...existing };
  }
  if (order.status !== 'pending' && order.status !== 'failed') {
    // 다른 요청이 먼저 '확정 못 함'으로 기록했다
    return { ok: false, code: toUnconfirmedCode(order.failureCode) };
  }

  // 샵 줄을 매물 줄보다 먼저 잠근다(#715 nnoinn). 홀딩·시간대 홀딩·다시 열기·트리거와 같은 묶음 마감이 모두 샵 줄을 먼저 잡고 매물 줄을 잠그므로,
  // 여기서 거꾸로 잠그면 같은 묶음의 두 결제가 동시에 올 때 서로 상대가 잠근 줄을 기다리다 DB가 한쪽을 실패시킨다(교착).
  // 매물의 샵은 바뀌지 않아서 잠그지 않고 먼저 읽어도 된다
  const [owning] = await tx
    .select({ shopId: slots.shopId })
    .from(slots)
    .where(eq(slots.id, order.slotId));
  if (!owning) throw new Error(`매물이 없어요: ${order.slotId}`);
  await lockShopRow(tx, owning.shopId);
  const [slot] = await tx
    .select({
      shopId: slots.shopId,
      status: slots.status,
      holdCustomerId: slots.holdCustomerId,
      holdExpiresAt: slots.holdExpiresAt,
      startAt: slots.startAt,
      endAt: slots.endAt,
      designerId: slots.designerId,
      discountRate: slots.discountRate,
    })
    .from(slots)
    .where(eq(slots.id, order.slotId))
    .for('update');
  if (!slot) throw new Error(`매물이 없어요: ${order.slotId}`);
  // 같은 시간 매물(S-110, #615 7번): 같은 묶음에 이미 예약된 매물이 있으면 이 결제는 확정하지 않는다(팔린 것과 같게 자동 취소).
  // 홀딩이 끝난 직후 늦게 온 결제 확인과 다른 손님의 새 홀딩이 겹치면 같은 묶음에 결제가 둘 들어올 수 있어서다
  const sameTimeReserved =
    (await sameTimeConflict(tx, {
      key: {
        shopId: slot.shopId,
        startAt: slot.startAt,
        endAt: slot.endAt,
        designerId: slot.designerId,
      },
      slotId: order.slotId,
      now: input.paidAt,
    })) === 'reserved';

  let blocked: UnconfirmedCode | null =
    (slot.status !== 'scheduled' && slot.status !== 'published') || sameTimeReserved
      ? 'SLOT_SOLD'
      : slot.holdCustomerId !== order.customerId ||
          !slot.holdExpiresAt ||
          // 앞 홀딩에서 만든 주문(#1052): 그 홀딩이 끝나고 같은 고객이 다시 홀딩한 사이 원장님이 가격·시간·옵션을 고쳤을 수 있다.
          // 홀딩은 늘리지 않으므로 시작은 끝 시각에서 홀딩 시간을 뺀 때이고, 주문의 동의 시각과 같은 앱 서버 시각이다
          order.agreedAt.getTime() < slot.holdExpiresAt.getTime() - HOLD_MINUTES * MINUTE_MS ||
          input.paidAt.getTime() > slot.holdExpiresAt.getTime()
        ? 'HOLD_EXPIRED'
        : // 예약된 줄 모르는 손님이 가지 못한 서비스의 돈을 내지 않게 돌려준다(#1088). 웹훅을 놓치면 정리 작업이나 다음 날 맞춰 보기가 늦게 안다
          input.now.getTime() >= slot.startAt.getTime()
          ? 'SLOT_STARTED'
          : null;
  if (blocked === 'SLOT_SOLD' && (await reservedByCustomer(tx, order))) {
    blocked = 'ALREADY_RESERVED';
  }
  if (!blocked && order.couponId) {
    // 쿠폰은 예약을 확정할 때 '사용됨'이 된다(#300). 그 사이 다른 결제에 쓰였으면 쿠폰을 뺀 금액이 맞지 않는 결제라 자동 취소한다
    const marked = await markCouponUsed(tx, {
      couponId: order.couponId,
      orderId: input.orderId,
      usedAt: input.paidAt,
    });
    if (!marked) blocked = 'AMOUNT_MISMATCH';
  }
  const paid = { pgStatus: input.pgStatus, payMethod: input.payMethod, paidAt: input.paidAt };
  if (blocked) {
    await tx
      .update(orders)
      .set({ ...paid, status: 'paid', failureCode: blocked })
      .where(eq(orders.id, input.orderId));
    return { ok: false, code: blocked };
  }

  // 신규 고객 표시(X-209): 이 예약을 넣기 전에 그 샵 이력이 없으면 첫 예약이다(X-104와 같은 기준, 같은 사람의 다른 계정 포함).
  // 위에서 샵 줄을 잠가서 같은 샵의 결제 확정이 차례로 돌므로, 동시에 와도 하나만 첫 예약이 된다
  const newCustomer = await isNewCustomer(order.customerId, slot.shopId, tx);
  // 수수료 등급과 플랫폼 수수료율(X-210): 결제한 때의 등급으로 정해 예약에 남긴다. 정산은 이 값만 쓰므로 그 뒤 등급이 바뀌어도 그대로다
  let { grade } = await readShopFeeGrade(tx, { shopId: slot.shopId, at: input.paidAt });
  // 파트너를 주는 작업(5분마다)보다 예약이 먼저 들어왔으면 여기서 조건을 보고 기록한다. 0%로 받던 파트너의 첫 예약에만 수수료가 붙지 않게 한다
  if (
    grade === 'standard' &&
    (await grantPartnerIfDue(tx, { shopId: slot.shopId, now: input.paidAt }))
  ) {
    grade = 'partner';
  }
  const platformFeeRate = platformFeeRateAt({
    at: input.paidAt,
    grade,
    discountRate: slot.discountRate,
    newCustomer,
  });
  const reservation = await insertReservation(tx, slot.shopId, {
    slotId: order.slotId,
    orderId: input.orderId,
    customerId: order.customerId,
    newCustomer,
    feeGrade: grade,
    platformFeeRate,
  });
  await tx
    .update(orders)
    .set({ ...paid, status: 'confirmed', failureCode: null, failureMessage: null })
    .where(eq(orders.id, input.orderId));
  await tx
    .update(slots)
    .set({ status: 'reserved', holdCustomerId: null, holdExpiresAt: null })
    .where(eq(slots.id, order.slotId));
  // 홀딩 기록(X-305): 결제로 끝났다
  await recordHoldEnd(tx, { slotId: order.slotId, reason: 'paid', now: input.paidAt });
  // 같은 묶음의 판매 전 한 시술 매물은 같은 시간 예약으로 마감한다(S-110)
  await closeSameTimeSlots(tx, { slotId: order.slotId, now: input.paidAt });
  return { ok: true, ...reservation };
}

/**
 * 포트원 취소가 끝난 결제 확인(paid) 주문을 자동 취소로 기록하고 환불 기록을 남긴다(C-406). 트랜잭션 안에서 부른다.
 * 예약을 만들기 전의 취소라 예약 칸은 비어 있고, 전액 환불·위약금 0이다. 실패 코드는 화면이 이유를 보여 주도록 그대로 둔다.
 * 주문 줄을 조건부로 바꾸므로 동시에 두 번 불러도 환불 기록은 한 줄이다. 기록했으면 true.
 * 쿠폰은 예약을 확정할 때만 '사용됨'이 되므로(#300), 자동 취소한 주문의 쿠폰은 쓰지 않은 그대로 남아 다시 쓸 수 있다
 */
export async function recordAutoCancel(
  tx: Tx,
  input: {
    orderId: string;
    /** 포트원이 알려 준 실제 환불액. 모르면 주문의 결제액 */
    refundAmount: number | null;
    pgCancellationId: string | null;
    now: Date;
  },
): Promise<boolean> {
  const [order] = await tx
    .update(orders)
    .set({ status: 'auto_cancelled', pgStatus: 'CANCELLED' })
    .where(and(eq(orders.id, input.orderId), eq(orders.status, 'paid')))
    .returning({ amount: orders.amount });
  if (!order) return false;
  await tx.insert(refunds).values({
    orderId: input.orderId,
    reason: 'auto_cancel',
    penaltyRate: 0,
    refundAmount: input.refundAmount ?? order.amount,
    penaltyAmount: 0,
    pgCancellationId: input.pgCancellationId,
    processedAt: input.now,
  });
  return true;
}

/**
 * 예약을 넣는다. 예약번호가 우연히 겹치면(reservations_code_unique) 새 번호로 다시 넣는다. savepoint라 바깥 트랜잭션은 그대로다.
 * 원장님이 끝 4자리로 방문을 확인하므로(#262), 같은 샵의 예정 예약과 끝 4자리가 같아도 새로 뽑는다.
 * 끝 4자리는 제약으로 막지 않아서, 같은 샵에서 거의 동시에 확정되면 드물게 겹칠 수 있다.
 * 마지막 시도에서도 겹치면 그대로 넣는다(결제는 끝났으니 예약을 못 만드는 것보다 낫다)
 */
async function insertReservation(
  tx: Tx,
  shopId: string,
  values: {
    slotId: string;
    orderId: string;
    customerId: string;
    newCustomer: boolean;
    feeGrade: FeeGrade;
    platformFeeRate: number;
  },
): Promise<{ reservationId: string; reservationCode: string }> {
  for (let attempt = 1; ; attempt++) {
    const code = newReservationCode();
    if (attempt < RESERVATION_CODE_TRIES && (await isTailTakenInShop(tx, shopId, code))) continue;
    try {
      return await tx.transaction(async (savepoint) => {
        const [row] = await savepoint
          .insert(reservations)
          .values({ ...values, code, status: 'confirmed' })
          .returning({ reservationId: reservations.id, reservationCode: reservations.code });
        return row;
      });
    } catch (error) {
      const constraint = violatedConstraint(error);
      if (constraint !== 'reservations_code_unique' || attempt >= RESERVATION_CODE_TRIES)
        throw error;
    }
  }
}

/** 같은 샵의 예정 예약 중 끝 4자리가 같은 예약이 있는지 */
async function isTailTakenInShop(tx: Tx, shopId: string, code: string): Promise<boolean> {
  const [row] = await tx
    .select({ id: reservations.id })
    .from(reservations)
    .innerJoin(slots, eq(slots.id, reservations.slotId))
    .where(
      and(
        eq(slots.shopId, shopId),
        eq(reservations.status, 'confirmed'),
        sql`right(${reservations.code}, ${RESERVATION_CODE_TAIL_LENGTH}) = ${reservationCodeTail(code)}`,
      ),
    )
    .limit(1);
  return row !== undefined;
}
