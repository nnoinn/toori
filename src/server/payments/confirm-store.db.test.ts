// 결제 확인 저장(confirmPaidOrder, readMyOrder, recordOrderOutcome, recordAutoCancel, W11 ②·W12)을 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// 확정 때 남기는 홀딩 기록의 결제 끝(X-305)과 예약의 신규 고객 표시(X-209), 수수료 등급과 플랫폼 수수료율(X-210)도 여기서 본다.
// 동시에 두 번 확인하는 경우는 confirm-concurrency.db.test.ts가 본다.

import { eq, inArray } from 'drizzle-orm';
import { afterAll, afterEach, expect, it, vi } from 'vitest';

import {
  coupons,
  orders,
  profiles,
  refunds,
  reservations,
  shopFeeGrades,
  slotHoldLogs,
  slots,
} from '@/db/schema';

import {
  createTestCustomer,
  createTestReservation,
  createTestShop,
  createTestUser,
  testSlot,
} from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../tests/db/test-db';
import {
  confirmPaidOrder,
  readMyOrder,
  recordAutoCancel,
  recordOrderOutcome,
} from './confirm-store';
import { ABANDONED_ORDER_CODE } from './errors';
import { recordHoldStart } from './hold-log-store';
import { createPendingOrder, newPaymentId } from './order-store';
import { RESERVATION_CODE_PATTERN } from './reservation-code';

// 런칭일(X-210)은 지금 비어 있다. 런칭 뒤의 비율과 파트너를 받는 기간을 보는 테스트만 값을 넣는다
const launch = vi.hoisted(() => ({ date: null as string | null }));
vi.mock('@/server/policy', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/server/policy')>();
  return {
    ...actual,
    get PLATFORM_FEE_LAUNCH_DATE() {
      return launch.date ?? actual.PLATFORM_FEE_LAUNCH_DATE;
    },
    platformFeeRateAt: (input: Parameters<typeof actual.platformFeeRateAt>[0]) =>
      actual.platformFeeRateAt(input, {
        launchDate: launch.date ?? actual.PLATFORM_FEE_LAUNCH_DATE,
      }),
  };
});
afterEach(() => {
  launch.date = null;
});

const NOW = new Date('2026-11-01T09:00:00+09:00');
const MINUTE = 60 * 1000;
const at = (minutes: number) => new Date(NOW.getTime() + minutes * MINUTE);

/** 승인 샵의 게시중 매물을 이 고객이 10분 홀딩하고 결제 대기 주문을 만든 상태 */
async function heldAndOrdered(
  tx: TestTx,
  slotExtra: Partial<typeof slots.$inferInsert> = {},
  withCoupon = false,
) {
  const shop = await createTestShop(tx, { status: 'approved' });
  const { userId, customerId } = await createTestCustomer(tx);
  const [slot] = await tx
    .insert(slots)
    .values(
      testSlot(shop, '10:00', '11:00', {
        holdCustomerId: customerId,
        holdExpiresAt: at(10),
        ...slotExtra,
      }),
    )
    .returning();
  const couponId = withCoupon ? await insertCoupon(tx, customerId) : null;
  const paymentId = newPaymentId();
  const orderId = await createPendingOrder(tx, {
    paymentId,
    slotId: slot.id,
    customerId,
    salePrice: 14_000,
    couponId,
    couponAmount: couponId ? 3000 : 0,
    amount: couponId ? 11_000 : 14_000,
    agreedAt: NOW,
  });
  return { shop, userId, customerId, slotId: slot.id, paymentId, orderId, couponId };
}

/** 같은 매물에 이 고객이 만든 결제 대기 주문 하나 더 */
async function orderAgain(
  tx: TestTx,
  input: { slotId: string; customerId: string; agreedAt: Date },
): Promise<string> {
  return createPendingOrder(tx, {
    paymentId: newPaymentId(),
    salePrice: 14_000,
    couponId: null,
    couponAmount: 0,
    amount: 14_000,
    ...input,
  });
}

/** 이 고객의 3,000원 쿠폰(기한 90일) */
async function insertCoupon(tx: TestTx, customerId: string) {
  const [row] = await tx
    .insert(coupons)
    .values({
      customerId,
      amount: 3000,
      reason: 'owner_fault_compensation',
      issuedAt: at(-60),
      expiresAt: at(90 * 24 * 60),
    })
    .returning({ id: coupons.id });
  return row.id;
}

/** 확정한 예약의 신규 고객 표시(X-209) */
async function newCustomerOf(tx: TestTx, reservationId: string) {
  const [row] = await tx
    .select({ newCustomer: reservations.newCustomer })
    .from(reservations)
    .where(eq(reservations.id, reservationId));
  return row.newCustomer;
}

/** 확정한 예약에 남은 수수료 등급과 플랫폼 수수료율(X-210) */
async function feeOf(tx: TestTx, reservationId: string) {
  const [row] = await tx
    .select({ grade: reservations.feeGrade, rate: reservations.platformFeeRate })
    .from(reservations)
    .where(eq(reservations.id, reservationId));
  return row;
}

/** 운영자가 준 우수 등급. 결제 시각(at(3))보다 먼저 시작하고 endsAt에 끝난다 */
async function giveExcellent(tx: TestTx, shopId: string, endsAt: Date) {
  await tx.insert(shopFeeGrades).values({
    shopId,
    grade: 'excellent',
    startsAt: at(-60),
    endsAt,
    reason: '가을 이벤트',
    grantedBy: await createTestUser(tx),
  });
}

/** 결제하기 전에 거둔 파트너 기록 */
async function giveRevokedPartner(tx: TestTx, shopId: string) {
  await tx.insert(shopFeeGrades).values({
    shopId,
    grade: 'partner',
    startsAt: at(-60),
    revokedAt: at(-30),
    revokeReason: '허위 매물',
  });
}

async function confirmedReservationId(tx: TestTx, orderId: string) {
  const result = await confirmPaidOrder(tx, { orderId, ...paidAt(3) });
  if (!result.ok) throw new Error('확정 실패');
  return result.reservationId;
}

/** 결제하자마자 확인했다. 늦게 확인한 결제는 now를 따로 넘긴다 */
const paidAt = (minutes: number) => ({
  pgStatus: 'PAID',
  payMethod: 'PaymentMethodCard',
  paidAt: at(minutes),
  now: at(minutes),
});

describeDb('결제 확인 저장 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('홀딩 시간 안에 결제했으면 예약 만들기·주문 확정·매물 예약됨·홀딩 비우기를 한 번에 한다', async () => {
    await withRollback(async (tx) => {
      const { customerId, slotId, orderId } = await heldAndOrdered(tx);
      const result = await confirmPaidOrder(tx, { orderId, ...paidAt(3) });
      if (!result.ok) throw new Error('확정 실패');
      expect(result.reservationCode).toMatch(RESERVATION_CODE_PATTERN);

      const [reservation] = await tx
        .select()
        .from(reservations)
        .where(eq(reservations.id, result.reservationId));
      expect(reservation).toMatchObject({ slotId, orderId, customerId, status: 'confirmed' });
      const [order] = await tx.select().from(orders).where(eq(orders.id, orderId));
      expect(order).toMatchObject({
        status: 'confirmed',
        pgStatus: 'PAID',
        payMethod: 'PaymentMethodCard',
        paidAt: at(3),
        failureCode: null,
      });
      const [slot] = await tx.select().from(slots).where(eq(slots.id, slotId));
      expect(slot).toMatchObject({ status: 'reserved', holdCustomerId: null, holdExpiresAt: null });
    });
  });

  it('결제로 확정되면 홀딩 기록(X-305)의 그 홀딩 줄을 paid로 끝내고, 홀딩이 끝난 뒤 들어온 결제는 기록을 건드리지 않는다', async () => {
    await withRollback(async (tx) => {
      const paid = await heldAndOrdered(tx);
      const late = await heldAndOrdered(tx);
      for (const { slotId } of [paid, late]) {
        await recordHoldStart(tx, { slotId, windowId: null, startedAt: NOW, expiresAt: at(10) });
      }
      expect((await confirmPaidOrder(tx, { orderId: paid.orderId, ...paidAt(3) })).ok).toBe(true);
      expect(await confirmPaidOrder(tx, { orderId: late.orderId, ...paidAt(11) })).toEqual({
        ok: false,
        code: 'HOLD_EXPIRED',
      });

      const logs = await tx
        .select({
          slotId: slotHoldLogs.slotId,
          endedAt: slotHoldLogs.endedAt,
          endReason: slotHoldLogs.endReason,
        })
        .from(slotHoldLogs)
        .where(inArray(slotHoldLogs.slotId, [paid.slotId, late.slotId]));
      expect(logs).toEqual(
        expect.arrayContaining([
          { slotId: paid.slotId, endedAt: at(3), endReason: 'paid' },
          { slotId: late.slotId, endedAt: null, endReason: null },
        ]),
      );
      expect(logs).toHaveLength(2);
    });
  });

  it('신규 고객 표시(X-209): 그 샵에 확정·완료 예약이 없으면 true다. 취소된 예약이나 다른 샵 예약만 있어도 true', async () => {
    await withRollback(async (tx) => {
      const first = await heldAndOrdered(tx);
      expect(await newCustomerOf(tx, await confirmedReservationId(tx, first.orderId))).toBe(true);

      const again = await heldAndOrdered(tx);
      await createTestReservation(tx, again.shop, again.customerId, '07:00', '08:00', 'cancelled');
      const otherShop = await createTestShop(tx, { status: 'approved' });
      await createTestReservation(tx, otherShop, again.customerId, '07:00', '08:00', 'completed');
      expect(await newCustomerOf(tx, await confirmedReservationId(tx, again.orderId))).toBe(true);
    });
  });

  it('신규 고객 표시(X-209): 그 샵에 이용 완료 예약이 있으면 false다. 같은 사람 표시가 같은 다른 고객 계정의 이력도 본다', async () => {
    await withRollback(async (tx) => {
      const visited = await heldAndOrdered(tx);
      await createTestReservation(
        tx,
        visited.shop,
        visited.customerId,
        '07:00',
        '08:00',
        'completed',
      );
      expect(await newCustomerOf(tx, await confirmedReservationId(tx, visited.orderId))).toBe(
        false,
      );

      // 로그인 정보까지 지운 뒤 다시 가입한 같은 사람(#154): 예전 계정이 그 샵에 확정 예약이 있다
      const rejoined = await heldAndOrdered(tx);
      const before = await createTestCustomer(tx);
      await tx
        .update(profiles)
        .set({ identityHash: 'same-person-x209' })
        .where(inArray(profiles.id, [rejoined.userId, before.userId]));
      await createTestReservation(
        tx,
        rejoined.shop,
        before.customerId,
        '07:00',
        '08:00',
        'confirmed',
      );
      expect(await newCustomerOf(tx, await confirmedReservationId(tx, rejoined.orderId))).toBe(
        false,
      );
    });
  });

  it('수수료 등급(X-210): 런칭일이 비어 있으면 등급은 그대로 남기고 플랫폼 수수료율은 모두 0%다', async () => {
    await withRollback(async (tx) => {
      // 파트너를 거둔 샵이라 일반이지만 런칭 전이라 0%다
      const standard = await heldAndOrdered(tx);
      await giveRevokedPartner(tx, standard.shop.shopId);
      expect(await feeOf(tx, await confirmedReservationId(tx, standard.orderId))).toEqual({
        grade: 'standard',
        rate: 0,
      });
      const partner = await heldAndOrdered(tx);
      expect(await feeOf(tx, await confirmedReservationId(tx, partner.orderId))).toEqual({
        grade: 'partner',
        rate: 0,
      });
    });
  });

  it('수수료 등급(X-210): 파트너로 기록하는 작업보다 예약이 먼저 확정되면 그 자리에서 파트너로 기록하고 0%를 남긴다. 거둔 샵은 다시 주지 않고 일반이다', async () => {
    launch.date = '2026-10-01';
    await withRollback(async (tx) => {
      const { shop, orderId, slotId } = await heldAndOrdered(tx);
      const reservationId = await confirmedReservationId(tx, orderId);
      expect(await feeOf(tx, reservationId)).toEqual({ grade: 'partner', rate: 0 });
      // 같은 주문을 다시 확인해도 기록은 하나다. 시작은 확정한 때가 아니라 매물이 게시된 때다
      expect(await confirmedReservationId(tx, orderId)).toBe(reservationId);
      const [slot] = await tx
        .select({ publishAt: slots.publishAt })
        .from(slots)
        .where(eq(slots.id, slotId));
      expect(
        await tx
          .select({
            grade: shopFeeGrades.grade,
            startsAt: shopFeeGrades.startsAt,
            grantedBy: shopFeeGrades.grantedBy,
            revokedAt: shopFeeGrades.revokedAt,
          })
          .from(shopFeeGrades)
          .where(eq(shopFeeGrades.shopId, shop.shopId)),
      ).toEqual([{ grade: 'partner', startsAt: slot.publishAt, grantedBy: null, revokedAt: null }]);

      const revoked = await heldAndOrdered(tx);
      await giveRevokedPartner(tx, revoked.shop.shopId);
      expect(await feeOf(tx, await confirmedReservationId(tx, revoked.orderId))).toEqual({
        grade: 'standard',
        rate: 8,
      });
    });
  });

  it('수수료 등급(X-210): 우수인 동안 확정되면 우수로 남기고, 파트너로 바꾸는 것은 작업에 맡긴다', async () => {
    launch.date = '2026-10-01';
    await withRollback(async (tx) => {
      const { shop, orderId } = await heldAndOrdered(tx);
      await giveExcellent(tx, shop.shopId, at(60));
      expect(await feeOf(tx, await confirmedReservationId(tx, orderId))).toEqual({
        grade: 'excellent',
        rate: 0,
      });
      const rows = await tx
        .select({ grade: shopFeeGrades.grade, revokedAt: shopFeeGrades.revokedAt })
        .from(shopFeeGrades)
        .where(eq(shopFeeGrades.shopId, shop.shopId));
      expect(rows).toEqual([{ grade: 'excellent', revokedAt: null }]);
    });
  });

  it('수수료 등급(X-210): 런칭 뒤에는 결제한 때의 등급으로 정한다. 일반은 할인율별(30% 할인 → 8%, 신규 고객도 같다), 등급이 끝나는 때부터 일반이다', async () => {
    // 4월에 런칭해 파트너를 받는 기간(9월 30일까지)이 끝난 뒤에 처음 게시한 샵들이다
    launch.date = '2026-04-01';
    await withRollback(async (tx) => {
      const standard = await heldAndOrdered(tx);
      const standardId = await confirmedReservationId(tx, standard.orderId);
      expect(await newCustomerOf(tx, standardId)).toBe(true);
      expect(await feeOf(tx, standardId)).toEqual({ grade: 'standard', rate: 8 });

      // 결제 시각(at(3)) 바로 뒤에 끝나는 등급은 아직 우수, 결제 시각에 끝나는 등급은 일반
      const stillExcellent = await heldAndOrdered(tx);
      await giveExcellent(tx, stillExcellent.shop.shopId, new Date(at(3).getTime() + 1));
      const excellentId = await confirmedReservationId(tx, stillExcellent.orderId);
      expect(await feeOf(tx, excellentId)).toEqual({ grade: 'excellent', rate: 0 });
      const ended = await heldAndOrdered(tx);
      await giveExcellent(tx, ended.shop.shopId, at(3));
      expect(await feeOf(tx, await confirmedReservationId(tx, ended.orderId))).toEqual({
        grade: 'standard',
        rate: 8,
      });

      // 확정된 뒤에 파트너가 되고 같은 주문을 다시 확인해도 그 예약의 등급과 비율은 그대로다
      await tx
        .insert(shopFeeGrades)
        .values({ shopId: standard.shop.shopId, grade: 'partner', startsAt: at(2) });
      expect(await confirmedReservationId(tx, standard.orderId)).toBe(standardId);
      expect(await feeOf(tx, standardId)).toEqual({ grade: 'standard', rate: 8 });
    });
  });

  it('이미 확정된 주문을 다시 확인하면 같은 예약을 돌려주고 더 만들지 않는다', async () => {
    await withRollback(async (tx) => {
      const { slotId, orderId } = await heldAndOrdered(tx);
      const first = await confirmPaidOrder(tx, { orderId, ...paidAt(3) });
      expect(await confirmPaidOrder(tx, { orderId, ...paidAt(3) })).toEqual(first);
      const rows = await tx.select().from(reservations).where(eq(reservations.slotId, slotId));
      expect(rows).toHaveLength(1);
    });
  });

  it('홀딩이 끝난 뒤 결제됐으면 확정하지 않고 주문을 결제 확인(paid)·HOLD_EXPIRED로 기록한다', async () => {
    await withRollback(async (tx) => {
      const { slotId, orderId, customerId } = await heldAndOrdered(tx);
      expect(await confirmPaidOrder(tx, { orderId, ...paidAt(11) })).toEqual({
        ok: false,
        code: 'HOLD_EXPIRED',
      });
      const [order] = await tx.select().from(orders).where(eq(orders.id, orderId));
      expect(order).toMatchObject({ status: 'paid', failureCode: 'HOLD_EXPIRED', paidAt: at(11) });
      const [slot] = await tx.select().from(slots).where(eq(slots.id, slotId));
      expect(slot).toMatchObject({ status: 'published', holdCustomerId: customerId });
      expect(await tx.select().from(reservations).where(eq(reservations.slotId, slotId))).toEqual(
        [],
      );
      // 한 번 기록된 뒤 다시 확인해도 같은 답
      expect(await confirmPaidOrder(tx, { orderId, ...paidAt(11) })).toEqual({
        ok: false,
        code: 'HOLD_EXPIRED',
      });
    });
  });

  it('홀딩이 끝나 다른 고객이 다시 홀딩한 매물이면 HOLD_EXPIRED', async () => {
    await withRollback(async (tx) => {
      const other = await createTestCustomer(tx);
      const { orderId } = await heldAndOrdered(tx, {
        holdCustomerId: other.customerId,
        holdExpiresAt: at(20),
      });
      expect(await confirmPaidOrder(tx, { orderId, ...paidAt(15) })).toEqual({
        ok: false,
        code: 'HOLD_EXPIRED',
      });
    });
  });

  it('홀딩 1에서 만든 주문의 결제가 같은 고객의 홀딩 2 중에 끝나면 HOLD_EXPIRED이고, 홀딩 2는 그대로라 새 주문으로 예약할 수 있다(#1052)', async () => {
    await withRollback(async (tx) => {
      const { slotId, customerId, orderId } = await heldAndOrdered(tx);
      // 홀딩 1(0~10분)이 끝난 뒤 원장님이 가격을 고치고, 같은 고객이 12분에 다시 홀딩했다
      await tx
        .update(slots)
        .set({ holdCustomerId: customerId, holdExpiresAt: at(22) })
        .where(eq(slots.id, slotId));

      expect(await confirmPaidOrder(tx, { orderId, ...paidAt(13) })).toEqual({
        ok: false,
        code: 'HOLD_EXPIRED',
      });
      const [order] = await tx.select().from(orders).where(eq(orders.id, orderId));
      expect(order).toMatchObject({ status: 'paid', failureCode: 'HOLD_EXPIRED', paidAt: at(13) });
      const [slot] = await tx.select().from(slots).where(eq(slots.id, slotId));
      expect(slot).toMatchObject({
        status: 'published',
        holdCustomerId: customerId,
        holdExpiresAt: at(22),
      });
      expect(await tx.select().from(reservations).where(eq(reservations.slotId, slotId))).toEqual(
        [],
      );

      // 홀딩 1이 끝나자마자 다시 홀딩해서, 주문이 홀딩 2보다 아주 조금 먼저여도 확정하지 않는다
      const lastOrderId = await orderAgain(tx, {
        slotId,
        customerId,
        agreedAt: new Date(at(12).getTime() - 1),
      });
      expect(await confirmPaidOrder(tx, { orderId: lastOrderId, ...paidAt(13) })).toEqual({
        ok: false,
        code: 'HOLD_EXPIRED',
      });

      // 홀딩 2가 시작된 바로 그 시각에 만든 주문부터 확정한다
      const nextOrderId = await orderAgain(tx, { slotId, customerId, agreedAt: at(12) });
      const next = await confirmPaidOrder(tx, { orderId: nextOrderId, ...paidAt(14) });
      expect(next.ok).toBe(true);
    });
  });

  it('같은 고객이 두 탭에서 결제하면 두 번째는 ALREADY_RESERVED이고 앞 예약은 그대로다(#1052)', async () => {
    await withRollback(async (tx) => {
      const { slotId, customerId, orderId } = await heldAndOrdered(tx);
      const secondOrderId = await orderAgain(tx, { slotId, customerId, agreedAt: at(1) });
      const first = await confirmPaidOrder(tx, { orderId, ...paidAt(3) });
      if (!first.ok) throw new Error('확정 실패');

      const second = { orderId: secondOrderId, ...paidAt(4) };
      expect(await confirmPaidOrder(tx, second)).toEqual({ ok: false, code: 'ALREADY_RESERVED' });
      const [order] = await tx.select().from(orders).where(eq(orders.id, secondOrderId));
      expect(order).toMatchObject({ status: 'paid', failureCode: 'ALREADY_RESERVED' });
      const rows = await tx.select().from(reservations).where(eq(reservations.slotId, slotId));
      expect(rows).toMatchObject([
        { id: first.reservationId, orderId, customerId, status: 'confirmed' },
      ]);
      // 한 번 기록된 뒤 다시 확인해도 같은 답
      expect(await confirmPaidOrder(tx, second)).toEqual({ ok: false, code: 'ALREADY_RESERVED' });
    });
  });

  it('내가 이용을 마친 예약이 있는 매물도 ALREADY_RESERVED', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const { customerId } = await createTestCustomer(tx);
      const { slot } = await createTestReservation(
        tx,
        shop,
        customerId,
        '07:00',
        '08:00',
        'completed',
      );
      const orderId = await orderAgain(tx, { slotId: slot.id, customerId, agreedAt: at(1) });
      expect(await confirmPaidOrder(tx, { orderId, ...paidAt(3) })).toEqual({
        ok: false,
        code: 'ALREADY_RESERVED',
      });
    });
  });

  it('제때 결제했어도 서비스가 시작한 뒤에 알았으면 확정하지 않고 SLOT_STARTED. 시작 직전까지는 확정한다(#1088)', async () => {
    await withRollback(async (tx) => {
      // 10:00에 시작하는 매물을 09:00에 홀딩해 09:03에 결제했다
      const { slotId, orderId } = await heldAndOrdered(tx);
      expect(await confirmPaidOrder(tx, { orderId, ...paidAt(3), now: at(60) })).toEqual({
        ok: false,
        code: 'SLOT_STARTED',
      });
      const [order] = await tx.select().from(orders).where(eq(orders.id, orderId));
      expect(order).toMatchObject({
        status: 'paid',
        failureCode: 'SLOT_STARTED',
        paidAt: at(3),
      });
      expect(await tx.select().from(reservations).where(eq(reservations.slotId, slotId))).toEqual(
        [],
      );
    });
    await withRollback(async (tx) => {
      const { orderId } = await heldAndOrdered(tx);
      const justBefore = new Date(at(60).getTime() - 1);
      expect((await confirmPaidOrder(tx, { orderId, ...paidAt(3), now: justBefore })).ok).toBe(
        true,
      );
    });
  });

  it('다른 고객이 예약한 매물이거나 내가 예약했다 취소한 매물이면 ALREADY_RESERVED가 아니라 SLOT_SOLD', async () => {
    await withRollback(async (tx) => {
      const { shop, slotId, customerId, orderId } = await heldAndOrdered(tx);
      const other = await createTestCustomer(tx);
      // 이 고객이 다른 매물을 예약해 둔 것은 상관없다
      await createTestReservation(tx, shop, other.customerId, '07:00', '08:00', 'confirmed');
      const otherOrderId = await orderAgain(tx, {
        slotId,
        customerId: other.customerId,
        agreedAt: at(1),
      });
      const myOrderId = await orderAgain(tx, { slotId, customerId, agreedAt: at(2) });
      const first = await confirmPaidOrder(tx, { orderId, ...paidAt(3) });
      if (!first.ok) throw new Error('확정 실패');
      expect(await confirmPaidOrder(tx, { orderId: otherOrderId, ...paidAt(4) })).toEqual({
        ok: false,
        code: 'SLOT_SOLD',
      });

      await tx
        .update(reservations)
        .set({ status: 'cancelled', cancelActor: 'customer', cancelledAt: at(5) })
        .where(eq(reservations.id, first.reservationId));
      await tx.update(slots).set({ status: 'cancelled' }).where(eq(slots.id, slotId));
      expect(await confirmPaidOrder(tx, { orderId: myOrderId, ...paidAt(6) })).toEqual({
        ok: false,
        code: 'SLOT_SOLD',
      });
    });
  });

  it('이미 팔린 매물이면 SLOT_SOLD', async () => {
    await withRollback(async (tx) => {
      const { orderId } = await heldAndOrdered(tx, { status: 'reserved' });
      expect(await confirmPaidOrder(tx, { orderId, ...paidAt(3) })).toEqual({
        ok: false,
        code: 'SLOT_SOLD',
      });
    });
  });

  it('쿠폰을 쓴 주문을 확정하면 쿠폰을 그 주문에 쓴 것으로 바꾼다(#300)', async () => {
    await withRollback(async (tx) => {
      const { orderId, couponId } = await heldAndOrdered(tx, {}, true);
      const result = await confirmPaidOrder(tx, { orderId, ...paidAt(3) });
      expect(result.ok).toBe(true);
      const [coupon] = await tx.select().from(coupons).where(eq(coupons.id, couponId!));
      expect(coupon).toMatchObject({ usedOrderId: orderId, usedAt: at(3) });
    });
  });

  it('그 사이 다른 결제에 쓴 쿠폰이면 확정하지 않고 AMOUNT_MISMATCH로 기록한다(자동 취소 대상)', async () => {
    await withRollback(async (tx) => {
      const { customerId, slotId, orderId, couponId } = await heldAndOrdered(tx, {}, true);
      // 다른 주문이 이 쿠폰을 먼저 썼다(쓴 주문 칸만 채운다)
      const other = await heldAndOrdered(tx);
      await tx
        .update(coupons)
        .set({ usedOrderId: other.orderId, usedAt: at(1) })
        .where(eq(coupons.id, couponId!));

      expect(await confirmPaidOrder(tx, { orderId, ...paidAt(3) })).toEqual({
        ok: false,
        code: 'AMOUNT_MISMATCH',
      });
      const [order] = await tx.select().from(orders).where(eq(orders.id, orderId));
      expect(order).toMatchObject({ status: 'paid', failureCode: 'AMOUNT_MISMATCH' });
      const [slot] = await tx.select().from(slots).where(eq(slots.id, slotId));
      expect(slot.status).toBe('published');
      expect(
        await tx.select().from(reservations).where(eq(reservations.customerId, customerId)),
      ).toEqual([]);
      const [coupon] = await tx.select().from(coupons).where(eq(coupons.id, couponId!));
      expect(coupon.usedOrderId).toBe(other.orderId);
    });
  });

  it('readMyOrder는 내 주문만 읽고, 확정되면 예약을 같이 준다', async () => {
    await withRollback(async (tx) => {
      const { customerId, slotId, paymentId, orderId } = await heldAndOrdered(tx);
      expect(await readMyOrder(tx, paymentId, customerId)).toEqual({
        orderId,
        slotId,
        amount: 14_000,
        status: 'pending',
        pgStatus: null,
        failureCode: null,
        reservation: null,
      });
      const other = await createTestCustomer(tx);
      expect(await readMyOrder(tx, paymentId, other.customerId)).toBeNull();
      expect(await readMyOrder(tx, newPaymentId(), customerId)).toBeNull();

      const confirmed = await confirmPaidOrder(tx, { orderId, ...paidAt(3) });
      expect(await readMyOrder(tx, paymentId, customerId)).toMatchObject({
        status: 'confirmed',
        reservation: confirmed.ok
          ? { reservationId: confirmed.reservationId, reservationCode: confirmed.reservationCode }
          : null,
      });
    });
  });

  it('recordOrderOutcome은 결제 대기 주문에만 기록한다(확정된 주문은 그대로)', async () => {
    await withRollback(async (tx) => {
      const { orderId } = await heldAndOrdered(tx);
      expect(
        await recordOrderOutcome(tx, orderId, {
          status: 'failed',
          pgStatus: 'FAILED',
          failureCode: 'FAILED',
          failureMessage: '카드 한도 초과',
        }),
      ).toBe(true);
      const [failed] = await tx.select().from(orders).where(eq(orders.id, orderId));
      expect(failed).toMatchObject({ status: 'failed', failureMessage: '카드 한도 초과' });

      const second = await heldAndOrdered(tx, {});
      await confirmPaidOrder(tx, { orderId: second.orderId, ...paidAt(3) });
      expect(
        await recordOrderOutcome(tx, second.orderId, {
          status: 'failed',
          pgStatus: 'FAILED',
          failureCode: 'FAILED',
        }),
      ).toBe(false);
      const [still] = await tx.select().from(orders).where(eq(orders.id, second.orderId));
      expect(still.status).toBe('confirmed');
    });
  });

  /** 정리 작업이 결제 안 함으로 둔 주문(W12 ②) */
  async function abandoned(tx: TestTx) {
    const held = await heldAndOrdered(tx);
    await recordOrderOutcome(tx, held.orderId, {
      status: 'failed',
      pgStatus: 'READY',
      failureCode: ABANDONED_ORDER_CODE,
    });
    return held;
  }

  it('결제 안 함으로 둔 주문에 뒤늦게 결제가 들어오면 결제 대기처럼 처리한다', async () => {
    await withRollback(async (tx) => {
      const inTime = await abandoned(tx);
      const outcome = await confirmPaidOrder(tx, { orderId: inTime.orderId, ...paidAt(3) });
      expect(outcome.ok).toBe(true);
      const [confirmed] = await tx.select().from(orders).where(eq(orders.id, inTime.orderId));
      expect(confirmed).toMatchObject({ status: 'confirmed', failureCode: null });
    });
    await withRollback(async (tx) => {
      const late = await abandoned(tx);
      expect(await confirmPaidOrder(tx, { orderId: late.orderId, ...paidAt(11) })).toEqual({
        ok: false,
        code: 'HOLD_EXPIRED',
      });
      const [paid] = await tx.select().from(orders).where(eq(orders.id, late.orderId));
      expect(paid).toMatchObject({ status: 'paid', failureCode: 'HOLD_EXPIRED' });
    });
  });

  it('실패로 적힌 주문(결제 안 함, 결제사 실패)에는 뒤에 확인한 결과를 다시 기록한다', async () => {
    await withRollback(async (tx) => {
      const { orderId } = await abandoned(tx);
      expect(
        await recordOrderOutcome(tx, orderId, {
          status: 'paid',
          pgStatus: 'PAID',
          failureCode: 'AMOUNT_MISMATCH',
        }),
      ).toBe(true);
      const [paid] = await tx.select().from(orders).where(eq(orders.id, orderId));
      expect(paid).toMatchObject({ status: 'paid', failureCode: 'AMOUNT_MISMATCH' });

      const failed = await heldAndOrdered(tx);
      const reallyFailed = { status: 'failed', pgStatus: 'FAILED', failureCode: 'X' } as const;
      await recordOrderOutcome(tx, failed.orderId, reallyFailed);
      expect(
        await recordOrderOutcome(tx, failed.orderId, { ...reallyFailed, failureCode: 'Y' }),
      ).toBe(true);
      const [again] = await tx.select().from(orders).where(eq(orders.id, failed.orderId));
      expect(again).toMatchObject({ status: 'failed', failureCode: 'Y' });
    });
  });

  it('결제사 실패로 적힌 주문이 같은 번호로 결제되면 결제 대기처럼 확정하고, 홀딩이 끝났으면 자동 취소로 넘긴다(#1023 서-5)', async () => {
    const failedOnce = async (tx: TestTx) => {
      const held = await heldAndOrdered(tx);
      await recordOrderOutcome(tx, held.orderId, {
        status: 'failed',
        pgStatus: 'FAILED',
        failureCode: 'REJECT_CARD_COMPANY',
        failureMessage: '카드 한도 초과',
      });
      return held;
    };
    await withRollback(async (tx) => {
      const { orderId } = await failedOnce(tx);
      expect((await confirmPaidOrder(tx, { orderId, ...paidAt(3) })).ok).toBe(true);
      const [confirmed] = await tx.select().from(orders).where(eq(orders.id, orderId));
      expect(confirmed).toMatchObject({
        status: 'confirmed',
        failureCode: null,
        failureMessage: null,
      });
    });
    await withRollback(async (tx) => {
      const { orderId } = await failedOnce(tx);
      expect(await confirmPaidOrder(tx, { orderId, ...paidAt(11) })).toEqual({
        ok: false,
        code: 'HOLD_EXPIRED',
      });
      const [paid] = await tx.select().from(orders).where(eq(orders.id, orderId));
      expect(paid).toMatchObject({ status: 'paid', failureCode: 'HOLD_EXPIRED' });
    });
  });

  /** 홀딩이 끝난 뒤 결제되어 결제 확인(paid)·HOLD_EXPIRED로 남은 주문 */
  async function paidButExpired(tx: TestTx) {
    const held = await heldAndOrdered(tx);
    await confirmPaidOrder(tx, { orderId: held.orderId, ...paidAt(11) });
    return held;
  }
  const refundsOf = (tx: TestTx, orderId: string) =>
    tx.select().from(refunds).where(eq(refunds.orderId, orderId));

  it('recordAutoCancel은 주문을 자동 취소로 바꾸고 환불 기록을 남긴다. 예약은 없고 전액 환불·위약금 0', async () => {
    await withRollback(async (tx) => {
      const { orderId, slotId } = await paidButExpired(tx);
      expect(
        await recordAutoCancel(tx, {
          orderId,
          refundAmount: 14_000,
          pgCancellationId: 'cancellation-1',
          now: at(12),
        }),
      ).toBe(true);

      const [order] = await tx.select().from(orders).where(eq(orders.id, orderId));
      expect(order).toMatchObject({
        status: 'auto_cancelled',
        pgStatus: 'CANCELLED',
        failureCode: 'HOLD_EXPIRED',
        paidAt: at(11),
      });
      expect(await refundsOf(tx, orderId)).toMatchObject([
        {
          reservationId: null,
          reason: 'auto_cancel',
          band: null,
          penaltyRate: 0,
          refundAmount: 14_000,
          penaltyAmount: 0,
          pgCancellationId: 'cancellation-1',
          processedAt: at(12),
          processedBy: null,
        },
      ]);
      expect(await tx.select().from(reservations).where(eq(reservations.slotId, slotId))).toEqual(
        [],
      );
    });
  });

  it('환불액을 모르면 주문의 결제액으로, 금액이 달랐으면 포트원이 알려 준 금액으로 기록한다', async () => {
    await withRollback(async (tx) => {
      const unknown = await paidButExpired(tx);
      await recordAutoCancel(tx, {
        orderId: unknown.orderId,
        refundAmount: null,
        pgCancellationId: null,
        now: at(12),
      });
      expect(await refundsOf(tx, unknown.orderId)).toMatchObject([
        { refundAmount: 14_000, pgCancellationId: null },
      ]);
    });
    await withRollback(async (tx) => {
      const mismatch = await paidButExpired(tx);
      await recordAutoCancel(tx, {
        orderId: mismatch.orderId,
        refundAmount: 100,
        pgCancellationId: 'cancellation-2',
        now: at(12),
      });
      expect(await refundsOf(tx, mismatch.orderId)).toMatchObject([{ refundAmount: 100 }]);
    });
  });

  it('recordAutoCancel은 결제 확인(paid) 주문에만 기록한다. 두 번 불러도 환불 기록은 한 줄', async () => {
    await withRollback(async (tx) => {
      const input = { refundAmount: 14_000, pgCancellationId: 'c', now: at(12) };

      const paid = await paidButExpired(tx);
      expect(await recordAutoCancel(tx, { orderId: paid.orderId, ...input })).toBe(true);
      expect(await recordAutoCancel(tx, { orderId: paid.orderId, ...input })).toBe(false);
      expect(await refundsOf(tx, paid.orderId)).toHaveLength(1);

      const pending = await heldAndOrdered(tx);
      expect(await recordAutoCancel(tx, { orderId: pending.orderId, ...input })).toBe(false);
      expect(await refundsOf(tx, pending.orderId)).toEqual([]);

      const confirmed = await heldAndOrdered(tx);
      await confirmPaidOrder(tx, { orderId: confirmed.orderId, ...paidAt(3) });
      expect(await recordAutoCancel(tx, { orderId: confirmed.orderId, ...input })).toBe(false);
      expect(await refundsOf(tx, confirmed.orderId)).toEqual([]);
      const [still] = await tx.select().from(orders).where(eq(orders.id, confirmed.orderId));
      expect(still.status).toBe('confirmed');
    });
  });
});
