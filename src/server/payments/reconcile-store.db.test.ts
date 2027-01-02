// 포트원 결제와 맞춰 볼 우리 기록 읽기와 금액이 다른 환불 표시(#1088, HOLD-25)를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.

import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { refunds } from '@/db/schema';

import {
  createTestCustomer,
  createTestReservation,
  createTestShop,
} from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../tests/db/test-db';
import { createPendingOrder, newPaymentId } from './order-store';
import { markRefundForReview, readPaymentRecords, readRefundedPaymentIds } from './reconcile-store';

const kst = (dateTime: string) => new Date(`${dateTime}+09:00`);
const DONE_AT = kst('2026-11-01T12:00:00');

const refundOf = (
  booked: { order: { id: string }; reservation: { id: string } },
  values: Partial<typeof refunds.$inferInsert> = {},
): typeof refunds.$inferInsert => ({
  orderId: booked.order.id,
  reservationId: booked.reservation.id,
  reason: 'customer_cancel',
  penaltyRate: 30,
  refundAmount: 9_800,
  penaltyAmount: 4_200,
  processedAt: DONE_AT,
  ...values,
});

async function setup(tx: TestTx) {
  const shop = await createTestShop(tx, { status: 'approved' });
  const { customerId } = await createTestCustomer(tx);
  return { shop, customerId };
}

describeDb('포트원 결제와 맞춰 볼 기록 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('결제 번호마다 주문·예약 상태와 그 주문의 환불만 읽는다. 예약이 없으면 null, 우리 주문이 없는 번호는 빠진다', async () => {
    await withRollback(async (tx) => {
      const { shop, customerId } = await setup(tx);
      const booked = await createTestReservation(
        tx,
        shop,
        customerId,
        '10:00',
        '11:00',
        'confirmed',
      );
      const cancelled = await createTestReservation(
        tx,
        shop,
        customerId,
        '12:00',
        '13:00',
        'cancelled',
        { cancelledAt: DONE_AT, cancelActor: 'customer' },
      );
      const inserted = await tx
        .insert(refunds)
        .values([
          refundOf(cancelled, { reviewReason: '확인' }),
          refundOf(cancelled, {
            reason: 'void',
            status: 'requested',
            refundAmount: 4_200,
            penaltyAmount: 0,
            processedAt: null,
          }),
        ])
        .returning({ id: refunds.id, reason: refunds.reason });
      const idOf = (reason: string) => inserted.find((row) => row.reason === reason)!.id;
      const unpaid = newPaymentId();
      await createPendingOrder(tx, {
        paymentId: unpaid,
        slotId: cancelled.slot.id,
        customerId,
        salePrice: 14_000,
        couponAmount: 0,
        amount: 14_000,
        agreedAt: DONE_AT,
      });

      const records = await readPaymentRecords(tx, [
        booked.order.paymentId,
        cancelled.order.paymentId,
        unpaid,
        'toori-unknown',
      ]);
      expect([...records.keys()].toSorted()).toEqual(
        [booked.order.paymentId, cancelled.order.paymentId, unpaid].toSorted(),
      );
      expect(records.get(booked.order.paymentId)).toEqual({
        orderStatus: 'confirmed',
        reservationStatus: 'confirmed',
        refunds: [],
      });
      expect(records.get(unpaid)).toEqual({
        orderStatus: 'pending',
        reservationStatus: null,
        refunds: [],
      });
      const record = records.get(cancelled.order.paymentId)!;
      expect(record).toMatchObject({ orderStatus: 'confirmed', reservationStatus: 'cancelled' });
      expect(record.refunds).toHaveLength(2);
      expect(record.refunds).toEqual(
        expect.arrayContaining([
          {
            refundId: idOf('customer_cancel'),
            status: 'done',
            amount: 9_800,
            processedAt: DONE_AT,
            reviewReason: '확인',
          },
          {
            refundId: idOf('void'),
            status: 'requested',
            amount: 4_200,
            processedAt: null,
            reviewReason: null,
          },
        ]),
      );
      expect(await readPaymentRecords(tx, [])).toEqual(new Map());
    });
  });

  it('그 기간에 돈을 돌려줬다고 적은 결제 번호를 한 번씩만 준다. 0원·진행 중·기간 밖은 빠진다', async () => {
    await withRollback(async (tx) => {
      const { shop, customerId } = await setup(tx);
      const range = { from: kst('2020-01-01T04:00:00'), until: kst('2020-01-04T03:30:00') };
      const cancelled = (hour: number) =>
        createTestReservation(tx, shop, customerId, `${hour}:00`, `${hour}:30`, 'cancelled', {
          cancelledAt: DONE_AT,
          cancelActor: 'customer',
        });
      const [atEnd, twice, zero, waiting, atStart, tooLate] = [
        await cancelled(10),
        await cancelled(11),
        await cancelled(12),
        await cancelled(13),
        await cancelled(14),
        await cancelled(15),
      ];
      const inside = kst('2020-01-02T12:00:00');
      await tx
        .insert(refunds)
        .values([
          refundOf(atEnd, { processedAt: range.until }),
          refundOf(twice, { processedAt: inside }),
          refundOf(twice, { reason: 'void', penaltyAmount: 0, processedAt: inside }),
          refundOf(zero, { refundAmount: 0, processedAt: inside }),
          refundOf(waiting, { status: 'requested', processedAt: null }),
          refundOf(atStart, { processedAt: range.from }),
          refundOf(tooLate, { processedAt: new Date(range.until.getTime() + 1_000) }),
        ]);
      expect((await readRefundedPaymentIds(tx, range)).toSorted()).toEqual(
        [atEnd.order.paymentId, twice.order.paymentId].toSorted(),
      );
    });
  });

  it('그 환불에만 확인할 이유를 적고, 이미 이유가 있으면 바꾸지 않는다', async () => {
    await withRollback(async (tx) => {
      const { shop, customerId } = await setup(tx);
      const booked = await createTestReservation(
        tx,
        shop,
        customerId,
        '10:00',
        '11:00',
        'cancelled',
        { cancelledAt: DONE_AT, cancelActor: 'customer' },
      );
      const [target, other] = await tx
        .insert(refunds)
        .values([refundOf(booked), refundOf(booked, { reason: 'void', penaltyAmount: 0 })])
        .returning({ id: refunds.id });
      const reasonOf = async (id: string) =>
        (
          await tx
            .select({ reviewReason: refunds.reviewReason, amount: refunds.refundAmount })
            .from(refunds)
            .where(eq(refunds.id, id))
        )[0];

      expect(await markRefundForReview(tx, target.id, '첫 이유')).toBe(true);
      expect(await markRefundForReview(tx, target.id, '둘째 이유')).toBe(false);
      expect(await reasonOf(target.id)).toEqual({ reviewReason: '첫 이유', amount: 9_800 });
      expect(await reasonOf(other.id)).toEqual({ reviewReason: null, amount: 9_800 });
    });
  });
});
