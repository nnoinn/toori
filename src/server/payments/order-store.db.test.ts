// 주문 저장(createPendingOrder, W11 ①)을 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// 결제 대기 주문 한 줄에 동의 2개(환불 규정, 예약자 정보 제공)의 버전과 시각이 남는지, 결제 번호가 겹치면 막히는지 본다.

import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { orders, slots } from '@/db/schema';
import { CHECKOUT_CONSENT_VERSIONS } from '@/server/policy';

import { createTestCustomer, createTestShop, testSlot } from '../../../tests/db/fixtures';
import {
  closeTestDb,
  describeDb,
  type TestTx,
  violatedConstraint,
  withRollback,
} from '../../../tests/db/test-db';
import {
  createPendingOrder,
  markOrderChecked,
  newPaymentId,
  readOrderByPaymentId,
  readStaleOrders,
} from './order-store';

const AGREED_AT = new Date('2026-11-01T09:00:00+09:00');

async function setup(tx: TestTx) {
  const shop = await createTestShop(tx, { status: 'approved' });
  const { customerId } = await createTestCustomer(tx);
  const [slot] = await tx
    .insert(slots)
    .values(testSlot(shop, '10:00', '11:00'))
    .returning();
  return { slotId: slot.id, customerId };
}

describeDb('주문 저장 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('결제 대기 주문에 금액과 예약자(#1248), 동의 2개의 버전·시각을 남긴다', async () => {
    await withRollback(async (tx) => {
      const { slotId, customerId } = await setup(tx);
      const paymentId = newPaymentId();
      const orderId = await createPendingOrder(tx, {
        paymentId,
        slotId,
        customerId,
        booker: { name: '이예약', phone: '000-1111-2222' },
        salePrice: 14_000,
        couponAmount: 0,
        amount: 14_000,
        agreedAt: AGREED_AT,
      });
      const [row] = await tx.select().from(orders).where(eq(orders.id, orderId));
      expect(row).toMatchObject({
        paymentId,
        slotId,
        customerId,
        bookerName: '이예약',
        bookerPhone: '000-1111-2222',
        salePrice: 14_000,
        couponAmount: 0,
        amount: 14_000,
        status: 'pending',
        refundPolicyVersion: CHECKOUT_CONSENT_VERSIONS.refundPolicy,
        refundPolicyAgreedAt: AGREED_AT,
        bookerInfoVersion: CHECKOUT_CONSENT_VERSIONS.bookerInfo,
        bookerInfoAgreedAt: AGREED_AT,
        paidAt: null,
        pgStatus: null,
      });
    });
  });

  it('고른 추가 요금 옵션 줄과 옵션 금액(S-111 ②)을 주문에 그대로 남기고, 안 고르면 빈 목록과 0', async () => {
    await withRollback(async (tx) => {
      const { slotId, customerId } = await setup(tx);
      const extraOptions = [
        { id: 'opt-long', name: '기장 추가', amount: 5_000, group: '기장' },
        { id: 'opt-clinic', name: '클리닉', amount: 3_000 },
      ];
      const picked = await createPendingOrder(tx, {
        paymentId: newPaymentId(),
        slotId,
        customerId,
        salePrice: 14_000,
        extraOptions,
        optionsAmount: 8_000,
        couponAmount: 3_000,
        amount: 19_000,
        agreedAt: AGREED_AT,
      });
      const none = await createPendingOrder(tx, {
        paymentId: newPaymentId(),
        slotId,
        customerId,
        salePrice: 14_000,
        couponAmount: 0,
        amount: 14_000,
        agreedAt: AGREED_AT,
      });
      const read = async (orderId: string) =>
        (
          await tx
            .select({
              extraOptions: orders.extraOptions,
              optionsAmount: orders.optionsAmount,
              amount: orders.amount,
            })
            .from(orders)
            .where(eq(orders.id, orderId))
        )[0];
      expect(await read(picked)).toEqual({ extraOptions, optionsAmount: 8_000, amount: 19_000 });
      expect(await read(none)).toEqual({ extraOptions: [], optionsAmount: 0, amount: 14_000 });
    });
  });

  it('같은 결제 번호로 두 번 저장하면 막힌다', async () => {
    await withRollback(async (tx) => {
      const { slotId, customerId } = await setup(tx);
      const order = {
        paymentId: newPaymentId(),
        slotId,
        customerId,
        salePrice: 14_000,
        couponAmount: 0,
        amount: 14_000,
        agreedAt: AGREED_AT,
      };
      await createPendingOrder(tx, order);
      expect(await violatedConstraint(tx, (t) => createPendingOrder(t, order))).toBe(
        'orders_payment_id_unique',
      );
    });
  });

  it('readStaleOrders는 기준 시각 전에 만든 결제 대기·결제 확인 주문만 오래된 순서로 고른다', async () => {
    await withRollback(async (tx) => {
      const { slotId, customerId } = await setup(tx);
      /** 다른 테스트의 주문과 섞이지 않게 아주 오래전에 만든 것으로 둔다 */
      const make = async (status: string, createdAt: string) => {
        const paymentId = newPaymentId();
        const orderId = await createPendingOrder(tx, {
          paymentId,
          slotId,
          customerId,
          salePrice: 14_000,
          couponAmount: 0,
          amount: 14_000,
          agreedAt: AGREED_AT,
        });
        await tx
          .update(orders)
          .set({ status, createdAt: new Date(createdAt), updatedAt: new Date(createdAt) })
          .where(eq(orders.id, orderId));
        return { orderId, paymentId };
      };

      const paid = await make('paid', '2020-01-02T00:00:00Z');
      const pending = await make('pending', '2020-01-01T00:00:00Z');
      await make('confirmed', '2020-01-03T00:00:00Z');
      await make('failed', '2020-01-04T00:00:00Z');
      await make('auto_cancelled', '2020-01-05T00:00:00Z');
      await make('pending', '2020-06-01T00:00:00Z');

      const createdBefore = new Date('2020-03-01T00:00:00Z');
      expect(await readStaleOrders(tx, { createdBefore, limit: 10 })).toEqual([
        { ...pending, amount: 14_000, status: 'pending' },
        { ...paid, amount: 14_000, status: 'paid' },
      ]);
      expect(await readStaleOrders(tx, { createdBefore, limit: 1 })).toEqual([
        { ...pending, amount: 14_000, status: 'pending' },
      ]);

      // 결과를 정하지 못한 주문은 뒤로 간다
      await markOrderChecked(tx, pending.orderId, new Date('2020-02-01T00:00:00Z'));
      expect(await readStaleOrders(tx, { createdBefore, limit: 1 })).toEqual([
        { ...paid, amount: 14_000, status: 'paid' },
      ]);
    });
  });

  it('readStaleOrders에 주문 하나를 주면 그 주문만, 정리 대상일 때만 고른다(운영자 [다시 시도], #373 ①)', async () => {
    await withRollback(async (tx) => {
      const { slotId, customerId } = await setup(tx);
      const make = async (status: string, createdAt: string) => {
        const paymentId = newPaymentId();
        const orderId = await createPendingOrder(tx, {
          paymentId,
          slotId,
          customerId,
          salePrice: 14_000,
          couponAmount: 0,
          amount: 14_000,
          agreedAt: AGREED_AT,
        });
        await tx
          .update(orders)
          .set({ status, createdAt: new Date(createdAt) })
          .where(eq(orders.id, orderId));
        return { orderId, paymentId };
      };
      const older = await make('pending', '2020-01-01T00:00:00Z');
      const paid = await make('paid', '2020-01-02T00:00:00Z');
      const confirmed = await make('confirmed', '2020-01-03T00:00:00Z');
      const fresh = await make('paid', '2020-06-01T00:00:00Z');

      const createdBefore = new Date('2020-03-01T00:00:00Z');
      // 더 오래된 주문이 있어도 고른 주문만
      expect(await readStaleOrders(tx, { createdBefore, limit: 1, orderId: paid.orderId })).toEqual(
        [{ ...paid, amount: 14_000, status: 'paid' }],
      );
      expect(
        await readStaleOrders(tx, { createdBefore, limit: 1, orderId: older.orderId }),
      ).toEqual([{ ...older, amount: 14_000, status: 'pending' }]);
      // 이미 정리된 주문, 아직 결제 중일 수 있는 최근 주문은 고르지 않는다
      expect(
        await readStaleOrders(tx, { createdBefore, limit: 1, orderId: confirmed.orderId }),
      ).toEqual([]);
      expect(
        await readStaleOrders(tx, { createdBefore, limit: 1, orderId: fresh.orderId }),
      ).toEqual([]);
    });
  });

  it('readOrderByPaymentId는 결제 번호로 주문을 읽고, 없으면 null', async () => {
    await withRollback(async (tx) => {
      const { slotId, customerId } = await setup(tx);
      const paymentId = newPaymentId();
      const orderId = await createPendingOrder(tx, {
        paymentId,
        slotId,
        customerId,
        salePrice: 14_000,
        couponAmount: 0,
        amount: 14_000,
        agreedAt: AGREED_AT,
      });
      expect(await readOrderByPaymentId(tx, paymentId)).toEqual({
        orderId,
        paymentId,
        amount: 14_000,
        status: 'pending',
        failureCode: null,
      });
      expect(await readOrderByPaymentId(tx, newPaymentId())).toBeNull();
    });
  });
});
