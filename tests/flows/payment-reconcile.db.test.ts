// 웹훅도 오지 않고 손님도 돌아오지 않은 결제를 하루 한 번 포트원 목록과 맞춰 찾는 흐름(#1088, HOLD-25)을 처음부터 끝까지 본다.
// 돈이 움직이는 일이라, 두 번 돌아도 예약과 환불이 한 번뿐인지 같이 본다.
// 화면이 부르는 실제 서버 함수와 맞춰 보기를 테스트 DB에서 차례로 부르고, 바깥 서비스와 시각만 가짜(./fakes.ts)로 바꾼다.

import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';

import { selectRefundReviews } from '@/app/admin/payment-issues/queries';
import { getDb } from '@/db';
import { customers, orders, refunds, reservations, slots } from '@/db/schema';
import { holdSlot, startPayment } from '@/server/payments/checkout';
import { reconcilePayments } from '@/server/payments/reconcile';
import { handlePortOneWebhook } from '@/server/payments/webhook';
import { cancelReservation, previewRefund } from '@/server/refunds/cancel';

import { createTestCustomer, createTestShop } from '../db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../db/test-db';
import { enablePush, payHeldSlot, publishSlot } from './booking';
import { dataOf, flow, paidOnPortOne, resetFlow, runAfterTasks, signIn } from './fakes';

/** 포트원 목록에 나오지 않는 결제(상태가 바뀐 지 3일이 넘음) */
const unlisted = vi.hoisted(() => new Set<string>());

vi.mock('@/db', async () => (await import('./fakes')).fakeDb);
vi.mock('@/lib/request-time', async () => (await import('./fakes')).fakeRequestTime);
vi.mock('@/server/supabase/server', async () => (await import('./fakes')).fakeSupabase);
vi.mock('next/headers', async () => (await import('./fakes')).fakeNextHeaders);
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  ...(await import('./fakes')).fakeNextServer,
}));
vi.mock('@/server/payments/portone', async (importOriginal) => {
  const fakes = await import('./fakes');
  return {
    ...(await importOriginal<typeof import('@/server/payments/portone')>()),
    ...fakes.fakePortOne,
    // 돈이 오간 결제만 목록에 나온다. 기간과 쪽은 portone.test.ts와 reconcile.test.ts가 본다
    listPortOnePayments: async () => ({
      ok: true,
      payments: [...fakes.flow.payments]
        .filter(([paymentId, payment]) => payment.status !== 'FAILED' && !unlisted.has(paymentId))
        .map(([paymentId, payment]) => ({ ...payment, paymentId })),
      last: true,
    }),
  };
});
vi.mock('@/server/notifications/send-web-push', async () => (await import('./fakes')).fakeWebPush);

const kst = (dateTime: string) => new Date(`${dateTime}+09:00`);
const HOLD_AT = kst('2026-11-02T20:00:00');
/** 홀딩을 시작하고 몇 분 뒤 */
const at = (minutes: number) => new Date(HOLD_AT.getTime() + minutes * 60_000);
const NEXT_MORNING = kst('2026-11-03T04:00:00');
const PRICE = 45_000;

const NOTHING = {
  checked: 1,
  confirmed: 0,
  autoCancelled: 0,
  cancelRecorded: 0,
  review: 0,
  unresolved: 0,
  noOrder: 0,
  left: 0,
};

describeDb('놓친 결제를 하루 한 번 찾기 (서버 흐름, 실제 DB)', () => {
  beforeEach(() => {
    resetFlow();
    unlisted.clear();
    vi.stubEnv('NEXT_PUBLIC_PORTONE_STORE_ID', 'store-flow-test');
    vi.stubEnv('NEXT_PUBLIC_PORTONE_CHANNEL_KEY', 'channel-flow-test');
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });
  afterAll(closeTestDb);

  /** 손님이 매물을 10분 홀딩했다 */
  async function hold(tx: TestTx, startAt = kst('2026-11-04T15:00:00')) {
    flow.db = tx;
    const shop = await createTestShop(tx, { status: 'approved' });
    const customer = await createTestCustomer(tx);
    await tx
      .update(customers)
      .set({ phone: '010-0000-0000' })
      .where(eq(customers.id, customer.customerId));
    const slotId = await publishSlot(tx, shop, {
      startAt,
      endAt: new Date(startAt.getTime() + 60 * 60_000),
      publishAt: kst('2026-11-02T15:00:00'),
    });
    flow.now = HOLD_AT;
    signIn(customer.userId, 'customer');
    dataOf(await holdSlot(slotId));
    return { shop, slotId, customerId: customer.customerId, userId: customer.userId };
  }

  /** 카드가 거절돼 실패로 적힌 뒤, 같은 결제창에서 다시 결제했다. 결제 완료 웹훅은 오지 않는다 */
  async function paidAfterFailure(slotId: string, paidAt: Date): Promise<string> {
    const { paymentId } = dataOf(
      await startPayment({ slotId, refundPolicyAgreed: true, bookerInfoAgreed: true }),
    );
    paidOnPortOne(paymentId, PRICE, at(1));
    flow.payments.set(paymentId, {
      ...flow.payments.get(paymentId)!,
      status: 'FAILED',
      paidAt: null,
    });
    flow.now = at(1);
    await handlePortOneWebhook(
      getDb(),
      {
        webhookId: `test-${crypto.randomUUID()}`,
        payload: { type: 'Transaction.Failed', data: { paymentId } },
      },
      flow.now,
    );
    paidOnPortOne(paymentId, PRICE, paidAt);
    return paymentId;
  }

  const morning = (now = NEXT_MORNING) => {
    flow.now = now;
    return reconcilePayments(getDb(), now, () => true);
  };
  const orderOf = async (tx: TestTx, paymentId: string) =>
    (await tx.select().from(orders).where(eq(orders.paymentId, paymentId)))[0];

  it('돈은 빠졌는데 실패로 적힌 주문을 찾았을 때 서비스가 이미 시작했으면 전액 돌려주고 알린다. 다시 돌아도 환불은 한 번이다', async () => {
    await withRollback(async (tx) => {
      // 그날 밤 9시에 시작한 서비스다
      const { slotId, userId } = await hold(tx, kst('2026-11-02T21:00:00'));
      await enablePush(tx, userId, 'customer');
      const paymentId = await paidAfterFailure(slotId, at(4));
      expect((await orderOf(tx, paymentId)).status).toBe('failed');

      expect(await morning()).toEqual({ ...NOTHING, autoCancelled: 1 });
      const order = await orderOf(tx, paymentId);
      expect(order).toMatchObject({ status: 'auto_cancelled', failureCode: 'SLOT_STARTED' });
      expect(flow.cancels).toMatchObject([{ paymentId, amount: null }]);
      expect(await tx.select().from(refunds).where(eq(refunds.orderId, order.id))).toMatchObject([
        { reason: 'auto_cancel', refundAmount: PRICE, reviewReason: null },
      ]);
      await runAfterTasks();
      expect(flow.pushes).toHaveLength(1);

      expect(await morning()).toEqual(NOTHING);
      expect(flow.cancels).toHaveLength(1);
      expect(await tx.select().from(reservations).where(eq(reservations.slotId, slotId))).toEqual(
        [],
      );
    });
  });

  it('서비스가 시작하기 전이고 그 매물이 비어 있으면 예약을 한 번만 확정하고 알린다', async () => {
    await withRollback(async (tx) => {
      const { slotId, userId } = await hold(tx);
      await enablePush(tx, userId, 'customer');
      const paymentId = await paidAfterFailure(slotId, at(4));
      expect(await morning()).toEqual({ ...NOTHING, confirmed: 1 });
      await runAfterTasks();
      expect(flow.pushes).toHaveLength(1);
      expect(await morning()).toEqual(NOTHING);
      expect((await orderOf(tx, paymentId)).status).toBe('confirmed');
      expect(
        await tx.select().from(reservations).where(eq(reservations.slotId, slotId)),
      ).toHaveLength(1);
      expect(flow.cancels).toEqual([]);
    });
  });

  it('포트원에서만 취소된 예약을 찾아 취소로 기록한다', async () => {
    await withRollback(async (tx) => {
      const { slotId, customerId } = await hold(tx);
      const booked = await payHeldSlot(tx, { customerId, slotId, paidAt: at(4) });
      expect(await morning()).toEqual(NOTHING);

      // 운영자가 포트원 콘솔에서 취소했는데 웹훅이 오지 않았다
      flow.payments.set(booked.paymentId, {
        ...flow.payments.get(booked.paymentId)!,
        status: 'CANCELLED',
        cancellations: [{ id: 'console-1', amount: PRICE, reason: '콘솔 취소' }],
      });
      expect(await morning()).toEqual({ ...NOTHING, cancelRecorded: 1 });
      const [reservation] = await tx
        .select()
        .from(reservations)
        .where(eq(reservations.id, booked.reservationId));
      expect(reservation).toMatchObject({ status: 'cancelled', cancelActor: 'admin' });
      const [slot] = await tx.select().from(slots).where(eq(slots.id, slotId));
      expect(slot.status).toBe('cancelled');

      expect(await morning()).toEqual(NOTHING);
      expect(flow.cancels).toEqual([]);
    });
  });

  it('손님이 취소한 예약은 맞는 것으로 보고, 돈이 돌아가지 않았으면 운영자 화면에 한 번만 올린다', async () => {
    await withRollback(async (tx) => {
      const { slotId, customerId } = await hold(tx);
      const booked = await payHeldSlot(tx, { customerId, slotId, paidAt: at(4) });
      flow.now = at(20);
      const { refundAmount } = dataOf(await previewRefund(booked.reservationId));
      dataOf(
        await cancelReservation({
          reservationId: booked.reservationId,
          expectedRefundAmount: refundAmount,
        }),
      );
      expect(await morning()).toEqual(NOTHING);
      const before = (await selectRefundReviews(tx)).total;

      // 포트원은 취소하지 않은 것으로 안다. 결제한 지 오래돼서 목록에도 나오지 않는다
      flow.payments.set(booked.paymentId, {
        ...flow.payments.get(booked.paymentId)!,
        status: 'PAID',
        cancellations: [],
      });
      unlisted.add(booked.paymentId);
      expect(await morning()).toEqual({ ...NOTHING, review: 1 });
      expect((await selectRefundReviews(tx)).total).toBe(before + 1);
      const order = await orderOf(tx, booked.paymentId);
      expect(await tx.select().from(refunds).where(eq(refunds.orderId, order.id))).toMatchObject([
        {
          refundAmount,
          reviewReason: `포트원이 돌려준 돈은 0원인데, 기록한 환불은 ${refundAmount}원이에요`,
        },
      ]);

      // 다음 날도 같은 결제를 보지만 다시 올리지 않고, 돈은 건드리지 않는다
      expect(await morning(kst('2026-11-04T04:00:00'))).toEqual(NOTHING);
      expect(flow.cancels).toHaveLength(1);
    });
  });
});
