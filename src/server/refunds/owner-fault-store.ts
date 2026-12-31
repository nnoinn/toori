// 원장님 귀책 취소(X-207, S-409, #419)의 쿠폰·패널티 기록. 서버에서만 부른다.
// 환불이 끝난 원장님 귀책 취소를 기록하는 같은 트랜잭션(finishCancel)에서 부른다. 예약을 '취소'로 바꾼 쪽만 부르므로 한 번만 돈다.
// 다시 돌아도 보상 쿠폰은 원인 예약 하나에 한 장(coupons_compensation_unique), 패널티는 예약 하나에 하나(owner_penalties_reservation_id_unique)다

import 'server-only';

import { and, desc, eq, sql } from 'drizzle-orm';

import type { getDb } from '@/db';
import {
  adminActions,
  agreedCancelRequests,
  coupons,
  disputes,
  orders,
  ownerPenalties,
  reservations,
  slots,
} from '@/db/schema';
import {
  couponExpiresAt,
  OWNER_FAULT_COUPON_AMOUNT,
  OWNER_FAULT_PENALTY_AMOUNT,
} from '@/server/policy/owner-fault';

import { removeUnbundledSettlementItems } from './settlement-cleanup';

type Tx = Pick<ReturnType<typeof getDb>, 'select' | 'insert' | 'update' | 'delete'>;

/** 이의제기 결론을 [원장님 사정 취소로 바꿈]으로 시작한 운영자 처리 기록(A-104). 대상은 이의제기이고 메모는 결론 메모다 */
export const OWNER_FAULT_CHANGE_ACTION = 'dispute.owner_fault_cancel';

/** 보상 쿠폰 unique 인덱스 coupons_compensation_unique의 조건. 글자까지 같아야 ON CONFLICT가 그 인덱스를 찾는다 */
const COMPENSATION_COUPON = sql`reason = 'owner_fault_compensation'`;

export type OwnerFaultExtras = {
  /** 손님이 쓴 쿠폰을 돌려줬는지 */
  couponReturned: boolean;
};

/**
 * 원장님 귀책 취소의 나머지 기록(11/15 nnoinn):
 * 1. 손님이 쓴 쿠폰을 돌려준다(쓴 주문·시각을 비운다, 기한은 원래 그대로)
 * 2. 손님에게 보상 쿠폰 OWNER_FAULT_COUPON_AMOUNT원(COUPON_VALID_DAYS일째 되는 날 23:59:59까지)을 준다
 * 3. 샵에 패널티 OWNER_FAULT_PENALTY_AMOUNT원을 남긴다(목요일 정산 묶기가 아직 지급하지 않은 정산금에서 뗀다)
 * 4. 답을 기다리는 합의 후 취소 요청이 있으면 닫는다(closed)
 * 5. 확인 중인 이의제기가 있으면 결론을 '원장님 사정 취소로 바꿈'으로 기록한다(시작한 뒤에 확인된 취소, A-104). 이의제기는 서비스가 시작된
 *    뒤에만 받아서 시작 전 취소에는 없다. 결론을 기록한 운영자와 메모는 바꾸기를 시작한 처리 기록에서 온다
 * 6. 아직 묶이지 않은 정산 줄이 있으면 지운다(기준 금액 0)
 */
export async function recordOwnerFaultExtras(
  tx: Tx,
  input: { reservationId: string; orderId: string; now: Date },
): Promise<OwnerFaultExtras> {
  const [target] = await tx
    .select({
      customerId: reservations.customerId,
      shopId: slots.shopId,
      couponId: orders.couponId,
    })
    .from(reservations)
    .innerJoin(orders, eq(orders.id, reservations.orderId))
    .innerJoin(slots, eq(slots.id, reservations.slotId))
    .where(eq(reservations.id, input.reservationId));
  if (!target) throw new Error(`원장님 귀책 취소할 예약이 없어요: ${input.reservationId}`);

  let couponReturned = false;
  if (target.couponId) {
    const returned = await tx
      .update(coupons)
      .set({ usedOrderId: null, usedAt: null })
      .where(and(eq(coupons.id, target.couponId), eq(coupons.usedOrderId, input.orderId)))
      .returning({ id: coupons.id });
    couponReturned = returned.length > 0;
  }

  await tx
    .insert(coupons)
    .values({
      customerId: target.customerId,
      amount: OWNER_FAULT_COUPON_AMOUNT,
      reason: 'owner_fault_compensation',
      sourceReservationId: input.reservationId,
      issuedAt: input.now,
      expiresAt: couponExpiresAt(input.now),
    })
    .onConflictDoNothing({ target: coupons.sourceReservationId, where: COMPENSATION_COUPON });

  await tx
    .insert(ownerPenalties)
    .values({
      shopId: target.shopId,
      reservationId: input.reservationId,
      amount: OWNER_FAULT_PENALTY_AMOUNT,
      createdAt: input.now,
    })
    .onConflictDoNothing({ target: ownerPenalties.reservationId });

  await tx
    .update(agreedCancelRequests)
    .set({ status: 'closed', respondedAt: input.now })
    .where(
      and(
        eq(agreedCancelRequests.reservationId, input.reservationId),
        eq(agreedCancelRequests.status, 'requested'),
      ),
    );

  await resolveOwnerFaultDispute(tx, input);

  if (await removeUnbundledSettlementItems(tx, input.orderId)) {
    console.error(
      '[owner-fault] 정산에 묶인 뒤 원장님 사정 취소가 끝났어요. 지급 요청 전에 정산에서 빼 주세요:',
      input.reservationId,
    );
  }

  return { couponReturned };
}

/** 이 예약의 확인 중인 이의제기에 결론을 기록한다. 결론이 나면 정산 보류가 저절로 풀린다. 확인 중인 이의제기가 없으면 아무것도 하지 않는다 */
async function resolveOwnerFaultDispute(tx: Tx, input: { reservationId: string; now: Date }) {
  const isOpen = and(eq(disputes.reservationId, input.reservationId), eq(disputes.status, 'open'));
  const [open] = await tx.select({ id: disputes.id }).from(disputes).where(isOpen);
  if (!open) return;
  const [startedBy] = await tx
    .select({ adminId: adminActions.adminId, memo: adminActions.memo })
    .from(adminActions)
    .where(
      and(eq(adminActions.action, OWNER_FAULT_CHANGE_ACTION), eq(adminActions.targetId, open.id)),
    )
    .orderBy(desc(adminActions.createdAt))
    .limit(1);
  await tx
    .update(disputes)
    .set({
      status: 'resolved',
      outcome: 'owner_fault_cancel',
      result: startedBy?.memo ?? null,
      handledBy: startedBy?.adminId ?? null,
      handledAt: input.now,
    })
    .where(isOpen);
}
