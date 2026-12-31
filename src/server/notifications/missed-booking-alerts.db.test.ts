// 빠진 예약 확정·취소 알림을 찾아 보내기(#1023 서-13, NOTI-24)를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 본다.
// 알림 함수(alerts.ts)도 실제 것을 쓴다. 찾는 키와 보내는 키가 다르면 보낸 뒤에도 다시 찾혀서 여기서 걸린다.

import { asc, eq, inArray } from 'drizzle-orm';
import { afterAll, expect, it, vi } from 'vitest';

import type { getDb } from '@/db';
import {
  coupons,
  customers,
  disputes,
  notifications,
  orders,
  owners,
  refunds,
  reservations,
  shopMembers,
  shops,
} from '@/db/schema';

import {
  createTestCustomer,
  createTestDesigner,
  createTestReservation,
  createTestShop,
  createTestUser,
} from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../tests/db/test-db';
import { sendReservationConfirmed } from './alerts';
import { readMissedBookingAlerts } from './missed-booking-alert-store';
import { sendMissedBookingAlerts } from './missed-booking-alerts';

vi.mock('./send-web-push', () => ({ sendWebPush: async () => 'sent' }));

type Db = ReturnType<typeof getDb>;

/** 다른 테스트가 남긴 예약과 겹치지 않는 먼 시각 */
const NOW = new Date('2031-03-03T13:00:00+09:00');
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const ago = (ms: number) => new Date(NOW.getTime() - ms);
const LONG_AGO = ago(30 * DAY);

/** 손님 한 명과 승인된 샵. book으로 예약을 만든다(확정 시각을 정하지 않으면 한 달 전) */
async function setup(tx: TestTx) {
  const shop = await createTestShop(tx, { status: 'approved' });
  const customer = await createTestCustomer(tx);
  let hour = 8;
  const book = (
    status: 'confirmed' | 'cancelled' | 'completed',
    reservation: Partial<typeof reservations.$inferInsert> = {},
    slot: Parameters<typeof createTestReservation>[7] = {},
  ) => {
    hour += 1;
    const hm = (h: number) => `${String(h).padStart(2, '0')}:00`;
    return createTestReservation(
      tx,
      shop,
      customer.customerId,
      hm(hour),
      hm(hour + 1),
      status,
      { createdAt: LONG_AGO, ...reservation },
      slot,
    );
  };
  return { db: tx as unknown as Db, shop, owner: shop.createdBy, customer, book };
}

type Booked = Awaited<ReturnType<typeof createTestReservation>>;

function addRefund(
  tx: TestTx,
  booked: Pick<Booked, 'order' | 'reservation'>,
  reason: typeof refunds.$inferInsert.reason,
  processedAt: Date,
  extra: Partial<typeof refunds.$inferInsert> = {},
) {
  return tx.insert(refunds).values({
    orderId: booked.order.id,
    reservationId: booked.reservation.id,
    reason,
    penaltyRate: 0,
    refundAmount: 14_000,
    penaltyAmount: 0,
    processedAt,
    ...extra,
  });
}

/** 받은 알림: [받는 계정, 이름, 제목] */
async function inbox(tx: TestTx, userIds: string[]) {
  const rows = await tx
    .select({
      userId: notifications.userId,
      event: notifications.event,
      payload: notifications.payload,
    })
    .from(notifications)
    .where(inArray(notifications.userId, userIds))
    .orderBy(asc(notifications.event), asc(notifications.accountType));
  return rows.map((row) => [row.userId, row.event, (row.payload as { title: string }).title]);
}

const find = (db: Db) => readMissedBookingAlerts(db, { after: ago(DAY), until: ago(2 * MINUTE) });
const idOf = (alert: Awaited<ReturnType<typeof find>>[number]) =>
  alert.kind === 'auto_cancelled' ? alert.orderId : alert.reservationId;

describeDb('빠진 예약 확정·취소 알림 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('확정·취소·무효·자동 취소 알림이 빠졌으면 모두 찾아 보내고, 보낸 뒤에는 다시 찾지 않는다', async () => {
    await withRollback(async (tx) => {
      const { db, owner, customer, book } = await setup(tx);
      const confirmed = await book('confirmed', { createdAt: ago(3 * MINUTE) });
      const byCustomer = await book('cancelled');
      const byAdmin = await book('cancelled');
      const ownerFault = await book('cancelled');
      const agreed = await book('cancelled');
      const voided = await book('cancelled', { voidedAt: ago(20 * MINUTE) });
      const voidedNoRefund = await book('completed', { voidedAt: ago(10 * MINUTE) });
      const autoCancelled = await book('cancelled');
      await addRefund(tx, byCustomer, 'customer_cancel', ago(60 * MINUTE));
      await addRefund(tx, byAdmin, 'admin_exception', ago(50 * MINUTE));
      await addRefund(tx, ownerFault, 'owner_fault', ago(40 * MINUTE));
      await addRefund(tx, agreed, 'agreed_cancel', ago(30 * MINUTE));
      await addRefund(tx, voided, 'void', ago(20 * MINUTE), { refundAmount: 9_000 });
      // 자동 취소는 예약 없이 주문에만 남는다
      await addRefund(tx, autoCancelled, 'auto_cancel', ago(5 * MINUTE), { reservationId: null });
      // 쓴 쿠폰: 원장님 사정 취소는 돌려줬고(비어 있음), 무효한 예약의 쿠폰은 아직 그 주문에 쓴 채다
      const addCoupon = async (booked: Booked, usedOrderId: string | null) => {
        const [coupon] = await tx
          .insert(coupons)
          .values({
            customerId: customer.customerId,
            amount: 3_000,
            reason: 'owner_fault_compensation',
            issuedAt: LONG_AGO,
            expiresAt: NOW,
            usedOrderId,
          })
          .returning({ id: coupons.id });
        await tx.update(orders).set({ couponId: coupon.id }).where(eq(orders.id, booked.order.id));
      };
      await addCoupon(ownerFault, null);
      await addCoupon(voided, voided.order.id);

      expect(await find(db)).toEqual([
        { kind: 'confirmed', reservationId: confirmed.reservation.id },
        { kind: 'cancelled', reservationId: byCustomer.reservation.id, by: 'customer' },
        { kind: 'cancelled', reservationId: byAdmin.reservation.id, by: 'admin' },
        { kind: 'owner_fault', reservationId: ownerFault.reservation.id, couponReturned: true },
        { kind: 'agreed_cancel', reservationId: agreed.reservation.id },
        {
          kind: 'voided',
          reservationId: voided.reservation.id,
          refundAmount: 9_000,
          couponReturned: false,
        },
        {
          kind: 'voided',
          reservationId: voidedNoRefund.reservation.id,
          refundAmount: 0,
          couponReturned: false,
        },
        { kind: 'auto_cancelled', orderId: autoCancelled.order.id },
      ]);

      expect(await sendMissedBookingAlerts(db, NOW)).toEqual({ due: 8, failed: 0 });
      const received = await inbox(tx, [customer.userId, owner]);
      expect(received).toEqual([
        [customer.userId, 'payment.auto_cancelled', '결제가 취소됐어요'],
        [owner, 'reservation.agreed_cancel_agreed', '손님이 합의 후 취소에 동의했어요'],
        [customer.userId, 'reservation.cancelled', '예약이 취소됐어요'],
        [owner, 'reservation.cancelled', '예약이 취소됐어요'],
        [owner, 'reservation.cancelled', '예약이 취소됐어요'],
        [customer.userId, 'reservation.confirmed', '예약이 확정됐어요'],
        [owner, 'reservation.confirmed', '새 예약이 들어왔어요'],
        [customer.userId, 'reservation.owner_fault_cancelled', '원장님 사정으로 예약이 취소됐어요'],
        [customer.userId, 'reservation.voided', '예약이 무효 처리됐어요'],
        [customer.userId, 'reservation.voided', '예약이 무효 처리됐어요'],
        [owner, 'reservation.voided', '요청하신 예약 무효를 처리했어요'],
        [owner, 'reservation.voided', '요청하신 예약 무효를 처리했어요'],
      ]);

      expect(await sendMissedBookingAlerts(db, NOW)).toEqual({ due: 0, failed: 0 });
      expect(await inbox(tx, [customer.userId, owner])).toEqual(received);
    });
  });

  it('이의제기로 시작한 뒤에 바뀐 원장님 사정 취소(A-104)는 샵에 갈 알림이 빠진 것도 찾는다', async () => {
    await withRollback(async (tx) => {
      const { db, owner, customer, book } = await setup(tx);
      const addDispute = (booked: Booked, outcome: 'owner_fault_cancel' | 'no_change') =>
        tx.insert(disputes).values({
          reservationId: booked.reservation.id,
          type: 'after_start',
          content: '샵이 닫혀 있었어요',
          channel: 'app',
          status: 'resolved',
          outcome,
          receivedAt: ago(DAY),
          handledAt: ago(10 * MINUTE),
        });
      const changed = await book('cancelled');
      await addRefund(tx, changed, 'owner_fault', ago(10 * MINUTE));
      await addDispute(changed, 'owner_fault_cancel');
      const byOwner = await book('cancelled');
      await addRefund(tx, byOwner, 'owner_fault', ago(5 * MINUTE));
      await addDispute(byOwner, 'no_change');

      expect(await sendMissedBookingAlerts(db, NOW)).toEqual({ due: 2, failed: 0 });
      const toCustomer = [
        customer.userId,
        'reservation.owner_fault_cancelled',
        '원장님 사정으로 예약이 취소됐어요',
      ];
      const toOwner = [
        owner,
        'reservation.owner_fault_cancelled_by_dispute',
        '이의제기를 확인해 원장님 사정 취소로 바꿨어요',
      ];
      // 원장님이 시작 전에 직접 취소한 예약은 이의제기가 있었어도(바꿀 것 없음) 샵에 알리지 않는다
      expect(await inbox(tx, [customer.userId, owner])).toEqual([toCustomer, toCustomer, toOwner]);
      expect(await find(db)).toEqual([]);

      // 원장님 것만 빠졌으면 그것만 다시 보낸다
      await tx.delete(notifications).where(eq(notifications.userId, owner));
      expect((await find(db)).map(idOf)).toEqual([changed.reservation.id]);
      expect(await sendMissedBookingAlerts(db, NOW)).toEqual({ due: 1, failed: 0 });
      expect(await inbox(tx, [customer.userId, owner])).toEqual([toCustomer, toCustomer, toOwner]);
    });
  });

  it('방금 끝난 것(2분 안)과 24시간이 지난 것, 아직 끝나지 않은 환불은 찾지 않는다', async () => {
    await withRollback(async (tx) => {
      const { db, book } = await setup(tx);
      const justReady = await book('confirmed', { createdAt: ago(2 * MINUTE) });
      await book('confirmed', { createdAt: ago(2 * MINUTE - 1) });
      const almostADay = await book('confirmed', { createdAt: ago(DAY - 1) });
      await book('confirmed', { createdAt: ago(DAY) });
      const inTime = await book('cancelled');
      await addRefund(tx, inTime, 'customer_cancel', ago(2 * MINUTE));
      await addRefund(tx, await book('cancelled'), 'customer_cancel', ago(MINUTE));
      await addRefund(tx, await book('cancelled'), 'customer_cancel', ago(DAY));
      await addRefund(tx, await book('confirmed'), 'customer_cancel', ago(MINUTE), {
        status: 'requested',
        processedAt: null,
      });
      expect((await find(db)).map(idOf)).toEqual([
        almostADay.reservation.id,
        justReady.reservation.id,
        inTime.reservation.id,
      ]);
    });
  });

  it('확정 알림이 빠진 채 취소됐으면 취소 알림만 보낸다. 그사이 탈퇴한 손님에게는 보내지 않는다', async () => {
    await withRollback(async (tx) => {
      const { db, owner, customer, book } = await setup(tx);
      const cancelled = await book('cancelled', { createdAt: ago(30 * MINUTE) });
      await addRefund(tx, cancelled, 'customer_cancel', ago(10 * MINUTE));
      const ownerFault = await book('cancelled');
      await addRefund(tx, ownerFault, 'owner_fault', ago(5 * MINUTE));
      await tx
        .update(customers)
        .set({ withdrawnAt: ago(3 * MINUTE) })
        .where(eq(customers.id, customer.customerId));

      expect(await sendMissedBookingAlerts(db, NOW)).toEqual({ due: 1, failed: 0 });
      expect(await inbox(tx, [customer.userId, owner])).toEqual([
        [owner, 'reservation.cancelled', '예약이 취소됐어요'],
      ]);
    });
  });

  it('한 사람만 받지 못했으면 그 사람에게만 보내고, 이미 받은 사람에게는 다시 가지 않는다', async () => {
    await withRollback(async (tx) => {
      const { db, owner, customer, book } = await setup(tx);
      const { reservation } = await book('confirmed', { createdAt: ago(10 * MINUTE) });
      await sendReservationConfirmed(db, reservation.id);
      expect(await find(db)).toEqual([]);

      for (const lost of [owner, customer.userId]) {
        await tx.delete(notifications).where(eq(notifications.userId, lost));
        expect(await sendMissedBookingAlerts(db, NOW)).toEqual({ due: 1, failed: 0 });
        expect(await inbox(tx, [customer.userId, owner])).toEqual([
          [customer.userId, 'reservation.confirmed', '예약이 확정됐어요'],
          [owner, 'reservation.confirmed', '새 예약이 들어왔어요'],
        ]);
      }
    });
  });

  it('그 매물의 디자이너가 받지 못한 것도 찾는다. 나중에 들어온 디자이너나 매니저에게 지난 알림을 보내지 않는다', async () => {
    await withRollback(async (tx) => {
      const { db, shop, owner, customer, book } = await setup(tx);
      const [{ ownerId }] = await tx
        .select({ ownerId: shops.ownerId })
        .from(shops)
        .where(eq(shops.id, shop.shopId));
      const addStaff = async (
        staff: { designerId?: string; isManager?: boolean },
        joinedAt: Date,
      ) => {
        const userId = await createTestUser(tx);
        const [account] = await tx
          .insert(owners)
          .values({ userId, name: '김민지', phone: '000-0000-0000' })
          .returning({ id: owners.id });
        await tx.insert(shopMembers).values({
          shopId: shop.shopId,
          ownerId: account.id,
          role: 'staff',
          isManager: false,
          invitedBy: ownerId,
          joinedAt,
          ...staff,
        });
        return userId;
      };
      const minji = await createTestDesigner(tx, shop.shopId, '민지');
      const seoyeon = await createTestDesigner(tx, shop.shopId, '서연', { sortOrder: 1 });
      const ofMinji = { designerName: '민지', designerId: minji };
      const { reservation } = await book('confirmed', { createdAt: ago(10 * MINUTE) }, ofMinji);
      // 서연의 예약은 원장님과 손님이 이미 받았고, 서연은 그 뒤에 들어왔다
      const ofSeoyeon = await book(
        'confirmed',
        { createdAt: ago(20 * MINUTE) },
        { designerName: '서연', designerId: seoyeon },
      );
      await sendReservationConfirmed(db, reservation.id);
      await sendReservationConfirmed(db, ofSeoyeon.reservation.id);
      await addStaff({ designerId: seoyeon }, ago(5 * MINUTE));
      await addStaff({ isManager: true }, ago(DAY));
      expect(await find(db)).toEqual([]);

      const minjiUser = await addStaff({ designerId: minji }, ago(10 * MINUTE));
      expect(await sendMissedBookingAlerts(db, NOW)).toEqual({ due: 1, failed: 0 });
      expect(await inbox(tx, [minjiUser])).toEqual([
        [minjiUser, 'reservation.confirmed', '새 예약이 들어왔어요'],
      ]);
      // 원장님과 손님은 예약마다 한 번씩만 받았다
      expect(await inbox(tx, [owner, customer.userId])).toHaveLength(4);
      expect(await find(db)).toEqual([]);
    });
  });
});
