// 결제가 한 번 실패한 뒤 같은 결제 번호로 다시 시도해 결제된 경우(#1023 서-5, HOLD-18)를 처음부터 끝까지 본다.
// 결제창에서 카드가 거절되면 포트원은 실패 웹훅을 보내고, 손님이 같은 창에서 다시 결제하면 같은 번호로 결제 완료 웹훅이 온다.
// 실패로 적힌 주문을 다시 보지 않으면 돈은 빠졌는데 예약도 환불도 없다.
// 화면이 부르는 실제 서버 함수와 웹훅 처리를 테스트 DB에서 차례로 부르고, 바깥 서비스와 시각만 가짜(./fakes.ts)로 바꾼다.

import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';

import { getDb } from '@/db';
import { customers, orders, refunds, reservations, slots } from '@/db/schema';
import { confirmPayment, holdSlot, startPayment } from '@/server/payments/checkout';
import { autoCancelFail } from '@/server/payments/errors';
import { handlePortOneWebhook } from '@/server/payments/webhook';

import { createTestCustomer, createTestShop } from '../db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../db/test-db';
import { payHeldSlot, publishSlot } from './booking';
import { dataOf, flow, paidOnPortOne, resetFlow, signIn } from './fakes';

vi.mock('@/db', async () => (await import('./fakes')).fakeDb);
vi.mock('@/lib/request-time', async () => (await import('./fakes')).fakeRequestTime);
vi.mock('@/server/supabase/server', async () => (await import('./fakes')).fakeSupabase);
vi.mock('next/headers', async () => (await import('./fakes')).fakeNextHeaders);
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  ...(await import('./fakes')).fakeNextServer,
}));
vi.mock('@/server/payments/portone', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/server/payments/portone')>()),
  ...(await import('./fakes')).fakePortOne,
}));
vi.mock('@/server/notifications/send-web-push', async () => (await import('./fakes')).fakeWebPush);

const kst = (dateTime: string) => new Date(`${dateTime}+09:00`);
const HOLD_AT = kst('2026-11-02T08:40:00');
/** 홀딩을 시작하고 몇 분 뒤 */
const at = (minutes: number) => new Date(HOLD_AT.getTime() + minutes * 60_000);

describeDb('결제 실패 뒤 같은 결제 번호로 결제 (서버 흐름, 실제 DB)', () => {
  beforeEach(() => {
    resetFlow();
    vi.stubEnv('NEXT_PUBLIC_PORTONE_STORE_ID', 'store-flow-test');
    vi.stubEnv('NEXT_PUBLIC_PORTONE_CHANNEL_KEY', 'channel-flow-test');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });
  afterAll(closeTestDb);

  /** 손님이 매물을 홀딩하고 결제창까지 열었다. 결제 번호를 돌려준다 */
  async function openCheckout(tx: TestTx) {
    flow.db = tx;
    const shop = await createTestShop(tx, { status: 'approved' });
    const customer = await createTestCustomer(tx);
    await tx
      .update(customers)
      .set({ phone: '010-0000-0000' })
      .where(eq(customers.id, customer.customerId));
    const slotId = await publishSlot(tx, shop, {
      startAt: kst('2026-11-03T15:00:00'),
      endAt: kst('2026-11-03T16:00:00'),
      publishAt: kst('2026-11-01T15:00:00'),
    });
    flow.now = HOLD_AT;
    signIn(customer.userId, 'customer');
    dataOf(await holdSlot(slotId));
    const { paymentId } = dataOf(
      await startPayment({ slotId, refundPolicyAgreed: true, bookerInfoAgreed: true }),
    );
    return { slotId, customerId: customer.customerId, paymentId };
  }

  /** 결제창에서 카드가 거절됐다. 포트원에 물으면 실패(FAILED)로 답한다 */
  function rejectedOnPortOne(paymentId: string) {
    paidOnPortOne(paymentId, 45_000, flow.now);
    flow.payments.set(paymentId, {
      ...flow.payments.get(paymentId)!,
      status: 'FAILED',
      paidAt: null,
      failureCode: 'REJECT_CARD_COMPANY',
      failureReason: '카드 한도 초과',
    });
  }

  /** 포트원 웹훅 한 건. 부를 때마다 번호가 다른 웹훅이다 */
  const webhook = (type: string, paymentId: string) =>
    handlePortOneWebhook(
      getDb(),
      { webhookId: `test-${crypto.randomUUID()}`, payload: { type, data: { paymentId } } },
      flow.now,
    );

  const orderOf = async (tx: TestTx, paymentId: string) => {
    const [order] = await tx.select().from(orders).where(eq(orders.paymentId, paymentId));
    return order;
  };
  const bookingsOf = (tx: TestTx, slotId: string) =>
    tx.select().from(reservations).where(eq(reservations.slotId, slotId));

  it('실패 웹훅 뒤에 결제 완료 웹훅이 오면 예약을 확정하고, 손님 화면도 그 예약을 보여 준다', async () => {
    await withRollback(async (tx) => {
      const { slotId, paymentId } = await openCheckout(tx);
      flow.now = at(2);
      rejectedOnPortOne(paymentId);
      expect(await webhook('Transaction.Failed', paymentId)).toBe('done');
      expect(await orderOf(tx, paymentId)).toMatchObject({
        status: 'failed',
        failureCode: 'REJECT_CARD_COMPANY',
      });

      flow.now = at(4);
      paidOnPortOne(paymentId, 45_000, at(4));
      expect(await webhook('Transaction.Paid', paymentId)).toBe('done');
      expect(await orderOf(tx, paymentId)).toMatchObject({
        status: 'confirmed',
        failureCode: null,
      });
      const booked = await bookingsOf(tx, slotId);
      expect(booked).toHaveLength(1);
      const [slot] = await tx.select().from(slots).where(eq(slots.id, slotId));
      expect(slot.status).toBe('reserved');

      expect(dataOf(await confirmPayment({ paymentId }))).toEqual({
        reservationId: booked[0].id,
        reservationCode: booked[0].code,
      });
      expect(flow.cancels).toEqual([]);
    });
  });

  it('웹훅이 없어도 손님이 결과 화면으로 돌아오면 예약을 확정한다', async () => {
    await withRollback(async (tx) => {
      const { slotId, paymentId } = await openCheckout(tx);
      flow.now = at(2);
      rejectedOnPortOne(paymentId);
      expect(await confirmPayment({ paymentId })).toMatchObject({
        ok: false,
        error: { code: 'PAYMENT_FAILED', holdActive: true },
      });

      flow.now = at(4);
      paidOnPortOne(paymentId, 45_000, at(4));
      expect((await confirmPayment({ paymentId })).ok).toBe(true);
      expect(await bookingsOf(tx, slotId)).toHaveLength(1);
    });
  });

  it('홀딩 10분이 지난 뒤 결제됐으면 예약을 만들지 않고 전액 환불한다', async () => {
    await withRollback(async (tx) => {
      const { slotId, paymentId } = await openCheckout(tx);
      flow.now = at(9);
      rejectedOnPortOne(paymentId);
      await webhook('Transaction.Failed', paymentId);

      flow.now = at(12);
      paidOnPortOne(paymentId, 45_000, at(12));
      expect(await webhook('Transaction.Paid', paymentId)).toBe('done');
      const order = await orderOf(tx, paymentId);
      expect(order).toMatchObject({ status: 'auto_cancelled', failureCode: 'HOLD_EXPIRED' });
      expect(await bookingsOf(tx, slotId)).toEqual([]);
      expect(flow.cancels).toHaveLength(1);
      expect(await tx.select().from(refunds).where(eq(refunds.orderId, order.id))).toMatchObject([
        { reason: 'auto_cancel', refundAmount: 45_000 },
      ]);
      expect(await confirmPayment({ paymentId })).toEqual(autoCancelFail('HOLD_EXPIRED'));
    });
  });

  it('실패한 뒤 새 결제로 예약했으면, 앞 번호의 늦은 결제만 전액 환불하고 예약은 그대로 둔다', async () => {
    await withRollback(async (tx) => {
      const { slotId, customerId, paymentId } = await openCheckout(tx);
      flow.now = at(2);
      rejectedOnPortOne(paymentId);
      await webhook('Transaction.Failed', paymentId);
      const booked = await payHeldSlot(tx, { customerId, slotId, paidAt: at(4) });

      flow.now = at(5);
      paidOnPortOne(paymentId, 45_000, at(5));
      expect(await webhook('Transaction.Paid', paymentId)).toBe('done');
      expect(await orderOf(tx, paymentId)).toMatchObject({
        status: 'auto_cancelled',
        failureCode: 'ALREADY_RESERVED',
      });
      expect(flow.cancels.map((cancel) => cancel.paymentId)).toEqual([paymentId]);
      expect(await bookingsOf(tx, slotId)).toMatchObject([
        { id: booked.reservationId, status: 'confirmed' },
      ]);
    });
  });
});
