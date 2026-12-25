// 저장한 뒤 알림을 보내기 전에 서버가 멈춘 경우(#1023 서-13, NOTI-24)를 처음부터 끝까지 본다.
// 확정·취소는 저장이 끝난 뒤 응답을 보내고 나서 알린다. 그사이 서버가 멈추면 손님도 원장님도 모르므로, 5분마다 도는 작업이 찾아서 보낸다.
// 화면이 부르는 실제 서버 함수를 테스트 DB에서 차례로 부르고, 바깥 서비스와 시각만 가짜(./fakes.ts)로 바꾼다.

import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';

import { getDb } from '@/db';
import { customers, notifications, reservations } from '@/db/schema';
import { sendMissedBookingAlerts } from '@/server/notifications';
import { confirmPayment, holdSlot, startPayment } from '@/server/payments/checkout';
import { cancelReservation, previewRefund } from '@/server/refunds/cancel';

import { createTestCustomer, createTestShop } from '../db/fixtures';
import { closeTestDb, describeDb, withRollback } from '../db/test-db';
import { enablePush, publishSlot } from './booking';
import { dataOf, flow, paidOnPortOne, resetFlow, runAfterTasks, signIn } from './fakes';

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

describeDb('알림을 보내기 전에 서버가 멈춘 예약 (서버 흐름, 실제 DB)', () => {
  beforeEach(() => {
    resetFlow();
    vi.stubEnv('NEXT_PUBLIC_PORTONE_STORE_ID', 'store-flow-test');
    vi.stubEnv('NEXT_PUBLIC_PORTONE_CHANNEL_KEY', 'channel-flow-test');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });
  afterAll(closeTestDb);

  it('확정·취소 알림을 다음 작업이 한 번만 보낸다. 늦게 돌아온 처음 알림도 두 번 가지 않는다', async () => {
    await withRollback(async (tx) => {
      flow.db = tx;
      const shop = await createTestShop(tx, { status: 'approved' });
      const customer = await createTestCustomer(tx);
      const customerPhone = await enablePush(tx, customer.userId, 'customer');
      const ownerPhone = await enablePush(tx, shop.createdBy, 'owner');
      await tx
        .update(customers)
        .set({ phone: '010-0000-0000' })
        .where(eq(customers.id, customer.customerId));
      const slotId = await publishSlot(tx, shop, {
        startAt: kst('2026-11-03T15:00:00'),
        endAt: kst('2026-11-03T16:00:00'),
        publishAt: kst('2026-11-01T15:00:00'),
      });

      // 결제를 마쳐 예약이 확정됐는데, 응답 뒤의 알림을 보내기 전에 서버가 멈췄다
      flow.now = kst('2026-11-02T08:40:00');
      signIn(customer.userId, 'customer');
      dataOf(await holdSlot(slotId));
      const { paymentId } = dataOf(
        await startPayment({ slotId, refundPolicyAgreed: true, bookerInfoAgreed: true }),
      );
      flow.now = kst('2026-11-02T08:43:00');
      paidOnPortOne(paymentId, 45_000, flow.now);
      const { reservationId } = dataOf(await confirmPayment({ paymentId }));
      const lostConfirm = flow.afterTasks.splice(0);
      expect(lostConfirm.length).toBeGreaterThan(0);
      // 확정 시각은 DB가 지금으로 적어서 흐름의 시각에 맞춘다
      await tx
        .update(reservations)
        .set({ createdAt: flow.now })
        .where(eq(reservations.id, reservationId));
      const sentTo = () => flow.pushes.map((push) => [push.endpoint, push.title]).sort();
      expect(sentTo()).toEqual([]);

      flow.now = kst('2026-11-02T08:45:00');
      expect(await sendMissedBookingAlerts(getDb(), flow.now)).toEqual({ due: 1, failed: 0 });
      const confirmedAlerts = [
        [customerPhone, '예약이 확정됐어요'],
        [ownerPhone, '새 예약이 들어왔어요'],
      ].sort();
      expect(sentTo()).toEqual(confirmedAlerts);

      // 처음 알림이 늦게 돌아와도, 다음 작업이 또 돌아도 다시 가지 않는다
      flow.afterTasks.push(...lostConfirm);
      await runAfterTasks();
      expect(await sendMissedBookingAlerts(getDb(), flow.now)).toEqual({ due: 0, failed: 0 });
      expect(sentTo()).toEqual(confirmedAlerts);

      // 손님이 취소했는데 이번에도 알림 전에 멈췄다. 원장님에게 재등록 안내가 간다
      flow.pushes = [];
      flow.now = kst('2026-11-02T09:00:00');
      const { refundAmount } = dataOf(await previewRefund(reservationId));
      dataOf(await cancelReservation({ reservationId, expectedRefundAmount: refundAmount }));
      flow.afterTasks = [];
      flow.now = kst('2026-11-02T09:02:00');
      expect(await sendMissedBookingAlerts(getDb(), flow.now)).toEqual({ due: 1, failed: 0 });
      expect(flow.pushes).toEqual([
        expect.objectContaining({
          endpoint: ownerPhone,
          title: '예약 건이 취소되었습니다',
          url: `/owner/slots/${slotId}/relist`,
        }),
      ]);
      const rows = await tx
        .select({ status: notifications.status })
        .from(notifications)
        .where(eq(notifications.userId, shop.createdBy));
      expect(rows).toEqual([{ status: 'sent' }, { status: 'sent' }]);
    });
  });
});
