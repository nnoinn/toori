// 한 샵의 시작 전 예약 조회(OPS-21)를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// 취소할 수 있는 예약만 빠짐없이, 한 건씩 취소할 때와 같은 금액으로 읽는지 본다.

import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { customers, orders, refunds } from '@/db/schema';
import { OWNER_FAULT_COUPON_AMOUNT, OWNER_FAULT_PENALTY_AMOUNT } from '@/server/policy/owner-fault';

import {
  createTestCustomer,
  createTestReservation,
  createTestShop,
  designerNamed,
} from '../../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../../tests/db/test-db';
import { selectShopUpcomingReservations } from './upcoming-reservation-queries';

const kst = (time: string) => new Date(`2026-11-01T${time}:00+09:00`);

/** 진행 중인 환불 하나(포트원 결과를 기다리는 중) */
const requestRefund = (
  tx: TestTx,
  made: { order: { id: string }; reservation: { id: string } },
  reason: 'owner_fault' | 'agreed_cancel' | 'void',
) =>
  tx.insert(refunds).values({
    orderId: made.order.id,
    reservationId: made.reservation.id,
    reason,
    status: 'requested',
    penaltyRate: 0,
    refundAmount: 14_000,
    penaltyAmount: 0,
  });

describeDb('한 샵의 시작 전 예약 조회 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('이 샵의 예정 예약 중 시작하지 않은 것만 시작이 이른 것부터 준다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const other = await createTestShop(tx, { status: 'approved' });
      const { customerId } = await createTestCustomer(tx);
      const make = (
        start: string,
        end: string,
        status: 'confirmed' | 'completed' | 'cancelled' = 'confirmed',
        where = shop,
      ) => createTestReservation(tx, where, customerId, start, end, status);
      // 넣는 순서와 상관없이 시작이 이른 것부터
      const late = await make('15:00', '16:00');
      const early = await make('13:00', '14:00');
      // 시작한 예약, 딱 지금 시작하는 예약, 취소·이용 완료, 다른 샵 예약은 뺀다
      await make('10:00', '11:00');
      await make('12:00', '13:00');
      await make('16:00', '17:00', 'cancelled');
      await make('17:00', '18:00', 'completed');
      await make('14:00', '15:00', 'confirmed', other);

      const rows = await selectShopUpcomingReservations(tx, shop.shopId, kst('12:00'));
      expect(rows.map((row) => row.reservationId)).toEqual([
        early.reservation.id,
        late.reservation.id,
      ]);
      // 딱 1분 전이면 아직 시작하지 않았다
      expect(await selectShopUpcomingReservations(tx, shop.shopId, kst('11:59'))).toHaveLength(3);
      expect(await selectShopUpcomingReservations(tx, crypto.randomUUID(), kst('12:00'))).toEqual(
        [],
      );
    });
  });

  it('줄마다 예약 정보와, 한 건씩 취소할 때와 같은 금액(전액 환불·쓴 쿠폰·보상 쿠폰·패널티)을 준다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const { customerId } = await createTestCustomer(tx);
      await tx.update(customers).set({ name: '김손님' }).where(eq(customers.id, customerId));
      const { order, reservation, slot } = await createTestReservation(
        tx,
        shop,
        customerId,
        '13:00',
        '14:00',
        'confirmed',
        {},
        { menuName: '뿌리 염색', ...(await designerNamed(tx, shop.shopId, '지수')) },
      );
      await tx
        .update(orders)
        .set({ couponAmount: 3_000, amount: 11_000 })
        .where(eq(orders.id, order.id));
      // 손님이 직접 취소하면 환불이 없는 6시간 미만 예약도 원장님 사정이면 결제액 전부를 돌려준다
      const now = kst('12:00');
      expect(await selectShopUpcomingReservations(tx, shop.shopId, now)).toEqual([
        {
          reservationId: reservation.id,
          code: reservation.code,
          menuName: '뿌리 염색',
          designerName: '지수',
          customerName: '김손님',
          startAt: slot.startAt,
          paidAmount: 11_000,
          resuming: false,
          preview: {
            reservationId: reservation.id,
            cancellable: true,
            paidAmount: 11_000,
            refundAmount: 11_000,
            usedCouponAmount: 3_000,
            compensationCouponAmount: OWNER_FAULT_COUPON_AMOUNT,
            penaltyAmount: OWNER_FAULT_PENALTY_AMOUNT,
            startAt: slot.startAt.toISOString(),
            serverNow: now.toISOString(),
          },
        },
      ]);
    });
  });

  it('다른 취소나 무효가 진행 중인 예약은 고를 수 없고, 하던 원장님 사정 취소는 이어서 할 수 있다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const { customerId } = await createTestCustomer(tx);
      const make = (start: string, end: string) =>
        createTestReservation(tx, shop, customerId, start, end, 'confirmed');
      await requestRefund(tx, await make('13:00', '14:00'), 'agreed_cancel');
      await requestRefund(tx, await make('14:00', '15:00'), 'void');
      await requestRefund(tx, await make('15:00', '16:00'), 'owner_fault');
      await make('16:00', '17:00');

      const rows = await selectShopUpcomingReservations(tx, shop.shopId, kst('12:00'));
      expect(rows.map((row) => [row.preview !== null, row.resuming])).toEqual([
        [false, false],
        [false, false],
        [true, true],
        [true, false],
      ]);
      // 고를 수 없는 예약도 목록에는 남아서 결제액을 볼 수 있다
      expect(rows.map((row) => row.paidAmount)).toEqual([14_000, 14_000, 14_000, 14_000]);
    });
  });
});
