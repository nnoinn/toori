// 같은 시간 매물 연동(S-110 2-1, #615)을 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다: 홀딩, 결제 확정, 취소 뒤 다시 열기.
// 기댓값의 근거: docs/stage3-spec.md S-110, #615 4번(홀딩·예약·취소 표)·6번(원장님 사정 취소)·7번(늦게 온 결제)

import { eq, inArray } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { menus, orders, reservations, slots } from '@/db/schema';
import { acquireHold } from '@/server/payments/hold-store';
import { confirmPaidOrder } from '@/server/payments/confirm-store';
import { finishCancelRecord } from '@/server/refunds/refund-store';

import {
  createTestCustomer,
  createTestDesigner,
  createTestReservation,
  createTestShop,
  designerNamed,
  testSlot,
} from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../tests/db/test-db';
import { readSameTimeReopen, reopenSameTimeAfterOwnerFault, sameTimeHeldSql } from './same-time';

const at = (hm: string) => new Date(`2026-11-01T${hm}:00+09:00`);
const NOW = at('08:00');
const HOLD_END = at('08:10');

type Shop = Awaited<ReturnType<typeof createTestShop>>;

/** 같은 샵의 다른 메뉴(같은 서비스·같은 시작 시각 제약을 피하려고 매물마다 다른 메뉴를 쓴다) */
async function newMenu(tx: TestTx, shop: Shop) {
  const [row] = await tx
    .insert(menus)
    .values({
      shopId: shop.shopId,
      serviceType: 'cut',
      name: `커트 ${crypto.randomUUID().slice(0, 4)}`,
      listPrice: 20_000,
      durationMinutes: 60,
      sortOrder: 9,
    })
    .returning({ id: menus.id });
  return row.id;
}

async function addSlot(
  tx: TestTx,
  shop: Shop,
  start: string,
  end: string,
  extra: Partial<typeof slots.$inferInsert> = {},
) {
  const [row] = await tx
    .insert(slots)
    .values(testSlot(shop, start, end, { menuId: await newMenu(tx, shop), ...extra }))
    .returning({ id: slots.id });
  return row.id;
}

async function statusOf(tx: TestTx, slotId: string) {
  const [row] = await tx
    .select({ status: slots.status, closeReason: slots.closeReason })
    .from(slots)
    .where(eq(slots.id, slotId));
  return row;
}

/** 매물의 다시 연 시각(조건 알림이 게시 시각처럼 본다, #750 12/11) */
async function reopenedAtOf(tx: TestTx, slotId: string) {
  const [row] = await tx
    .select({ reopenedAt: slots.reopenedAt })
    .from(slots)
    .where(eq(slots.id, slotId));
  return row.reopenedAt;
}

/** 이 고객이 홀딩한 매물의 결제 대기 주문 */
async function pendingOrder(tx: TestTx, slotId: string, customerId: string) {
  const [order] = await tx
    .insert(orders)
    .values({
      paymentId: `test_${crypto.randomUUID()}`,
      slotId,
      customerId,
      salePrice: 14_000,
      amount: 14_000,
      refundPolicyVersion: 'test',
      refundPolicyAgreedAt: NOW,
      status: 'pending',
    })
    .returning({ id: orders.id });
  return order.id;
}

const paid = (orderId: string) => ({
  orderId,
  pgStatus: 'PAID',
  payMethod: null,
  paidAt: at('08:05'),
  now: at('08:05'),
});

/** 예약된 매물(이름 없음, 10~11시)과 같이 마감된 매물들. 취소 뒤 다시 열기를 본다 */
async function bookedWithClosed(tx: TestTx, shop: Shop, customerId: string) {
  const { reservation, order, slot } = await createTestReservation(
    tx,
    shop,
    customerId,
    '10:00',
    '11:00',
    'confirmed',
  );
  const closed = { status: 'closed' as const, closeReason: 'same_time_booked', closedAt: NOW };
  const reopenable = await addSlot(tx, shop, '10:30', '11:30', closed);
  // 같은 시간 예약이 아닌 이유로 마감한 매물은 열지 않는다
  const otherReason = await addSlot(tx, shop, '10:00', '11:00', {
    ...closed,
    closeReason: 'other_channel',
  });
  return { reservation, order, slot, reopenable, otherReason };
}

function cancelInput(
  target: Awaited<ReturnType<typeof bookedWithClosed>>,
  reason: 'customer_cancel' | 'owner_fault',
) {
  return {
    reason,
    reservationId: target.reservation.id,
    orderId: target.order.id,
    slotId: target.slot.id,
    band: null,
    penaltyRate: 0,
    refundAmount: 14_000,
    penaltyAmount: 0,
    pgCancellationId: null,
    reviewReason: null,
    hoursBeforeStart: 2,
    requestedAt: NOW,
    now: NOW,
  };
}

describeDb('같은 시간 매물 연동 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('같은 묶음에 결제 중이거나 예약된 매물이 있으면 홀딩을 막고, 디자이너가 다르면 막지 않는다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const [a, b, c, d] = [
        await createTestCustomer(tx),
        await createTestCustomer(tx),
        await createTestCustomer(tx),
        await createTestCustomer(tx),
      ];
      const jisu = await addSlot(
        tx,
        shop,
        '10:00',
        '11:00',
        await designerNamed(tx, shop.shopId, '지수'),
      );
      const jisuLater = await addSlot(
        tx,
        shop,
        '10:30',
        '11:30',
        await designerNamed(tx, shop.shopId, '지수'),
      );
      const minji = await addSlot(
        tx,
        shop,
        '10:00',
        '11:00',
        await designerNamed(tx, shop.shopId, '민지'),
      );
      const blank = await addSlot(tx, shop, '10:30', '11:30');
      const minjiLater = await addSlot(
        tx,
        shop,
        '10:30',
        '11:30',
        await designerNamed(tx, shop.shopId, '민지'),
      );
      const hold = (slotId: string, customerId: string) =>
        acquireHold(tx, { slotId, customerId, now: NOW });

      expect(await hold(jisu, a.customerId)).toMatchObject({ ok: true });
      // 같은 디자이너, 이름이 빈 매물은 결제 중인 묶음이라 막힌다
      expect(await hold(jisuLater, b.customerId)).toEqual({ ok: false, code: 'HELD_BY_OTHER' });
      expect(await hold(blank, b.customerId)).toEqual({ ok: false, code: 'HELD_BY_OTHER' });
      // 다른 디자이너는 같은 시간이라도 된다
      expect(await hold(minji, c.customerId)).toMatchObject({ ok: true });
      // 홀딩이 끝나면(시각만 지나면) 다시 홀딩할 수 있다
      expect(
        await acquireHold(tx, { slotId: jisuLater, customerId: d.customerId, now: at('08:11') }),
      ).toMatchObject({
        ok: true,
      });
      // 예약된 매물이 있는 묶음도 막힌다
      await tx
        .update(slots)
        .set({ status: 'reserved', holdCustomerId: null, holdExpiresAt: null })
        .where(eq(slots.id, minji));
      expect(await hold(minjiLater, b.customerId)).toEqual({ ok: false, code: 'HELD_BY_OTHER' });
    });
  });

  it('이름이 아니라 디자이너로 묶는다: 이름이 같은 다른 디자이너는 따로이고, 이름을 바꾼 디자이너의 지난 이름 매물은 같은 묶음이다(DESIGNER-06)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const [a, b] = [await createTestCustomer(tx), await createTestCustomer(tx)];
      const before = await createTestDesigner(tx, shop.shopId, '지수', { hiddenAt: NOW });
      const jisu = await createTestDesigner(tx, shop.shopId, '지수 실장');
      const target = await addSlot(tx, shop, '10:00', '11:00', {
        designerName: '지수 실장',
        designerId: jisu,
      });
      const oldName = await addSlot(tx, shop, '10:30', '11:30', {
        designerName: '지수',
        designerId: jisu,
      });
      const sameName = await addSlot(tx, shop, '10:30', '11:30', {
        designerName: '지수 실장',
        designerId: before,
      });

      expect(
        await acquireHold(tx, { slotId: target, customerId: a.customerId, now: NOW }),
      ).toMatchObject({ ok: true });
      const held = await tx
        .select({ id: slots.id, held: sameTimeHeldSql(NOW) })
        .from(slots)
        .where(inArray(slots.id, [oldName, sameName]));
      expect(new Map(held.map((row) => [row.id, row.held]))).toEqual(
        new Map([
          [oldName, true],
          [sameName, false],
        ]),
      );
      expect(
        await acquireHold(tx, { slotId: oldName, customerId: b.customerId, now: NOW }),
      ).toEqual({ ok: false, code: 'HELD_BY_OTHER' });

      // 예약되면 같은 디자이너 매물만 같이 마감한다
      const confirmed = await confirmPaidOrder(
        tx,
        paid(await pendingOrder(tx, target, a.customerId)),
      );
      expect(confirmed).toMatchObject({ ok: true });
      expect(await statusOf(tx, oldName)).toEqual({
        status: 'closed',
        closeReason: 'same_time_booked',
      });
      expect(await statusOf(tx, sameName)).toEqual({ status: 'published', closeReason: null });
    });
  });

  it('목록·상세의 "다른 고객이 결제 중"(sameTimeHeldSql): 같은 묶음의 다른 매물이 홀딩 중이면 참이고, 보는 손님 본인의 홀딩은 뺀다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const [a, b] = [await createTestCustomer(tx), await createTestCustomer(tx)];
      const heldBy = (customerId: string, until = HOLD_END) => ({
        holdCustomerId: customerId,
        holdExpiresAt: until,
      });
      const jisu = await addSlot(tx, shop, '10:00', '11:00', {
        ...(await designerNamed(tx, shop.shopId, '지수')),
        ...heldBy(a.customerId),
      });
      const jisuLater = await addSlot(
        tx,
        shop,
        '10:30',
        '11:30',
        await designerNamed(tx, shop.shopId, '지수'),
      );
      const blank = await addSlot(tx, shop, '10:30', '11:30');
      const minji = await addSlot(
        tx,
        shop,
        '10:00',
        '11:00',
        await designerNamed(tx, shop.shopId, '민지'),
      );
      const minjiHeld = await addSlot(tx, shop, '11:30', '12:30', {
        ...(await designerNamed(tx, shop.shopId, '민지')),
        ...heldBy(b.customerId),
      });
      const minjiLater = await addSlot(
        tx,
        shop,
        '12:00',
        '13:00',
        await designerNamed(tx, shop.shopId, '민지'),
      );
      // 홀딩이 끝난(시각이 지난) 매물은 결제 중이 아니다
      await addSlot(tx, shop, '13:00', '14:00', {
        ...(await designerNamed(tx, shop.shopId, '지수')),
        ...heldBy(b.customerId, at('07:59')),
      });
      const afterExpired = await addSlot(
        tx,
        shop,
        '13:30',
        '14:30',
        await designerNamed(tx, shop.shopId, '지수'),
      );
      const ids = { jisu, jisuLater, blank, minji, minjiHeld, minjiLater, afterExpired };

      const heldOf = async (viewerCustomerId?: string) => {
        const rows = await tx
          .select({ id: slots.id, held: sameTimeHeldSql(NOW, viewerCustomerId) })
          .from(slots)
          .where(inArray(slots.id, Object.values(ids)));
        const byId = new Map(rows.map((row) => [row.id, row.held]));
        return Object.fromEntries(Object.entries(ids).map(([name, id]) => [name, byId.get(id)]));
      };

      // 보는 손님이 없으면(로그인 전) 홀딩한 사람과 상관없이 같은 묶음의 홀딩을 모두 본다
      expect(await heldOf()).toEqual({
        jisu: false, // 자기 자신의 홀딩은 보지 않는다
        jisuLater: true,
        blank: true, // 이름이 빈 매물은 모두와 묶인다
        minji: false, // 다른 디자이너
        minjiHeld: false,
        minjiLater: true,
        afterExpired: false,
      });
      // a가 보면 a 자신의 홀딩(지수 10시)은 빼고, b의 홀딩은 그대로 본다
      expect(await heldOf(a.customerId)).toEqual({
        jisu: false,
        jisuLater: false,
        blank: false,
        minji: false,
        minjiHeld: false,
        minjiLater: true,
        afterExpired: false,
      });
      // b가 보면 a의 홀딩은 다른 고객의 결제 중이고, b 자신의 홀딩(민지 11시 30분)은 뺀다
      expect(await heldOf(b.customerId)).toMatchObject({
        jisuLater: true,
        blank: true,
        minjiLater: false,
      });
    });
  });

  it('미리 올린 매물(DB는 게시예정, 게시 시각 지남)이 결제 중이어도 같은 묶음의 홀딩을 막는다(#764)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const [a, b] = [await createTestCustomer(tx), await createTestCustomer(tx)];
      // 시작 48시간 전보다 일찍 올린 매물은 scheduled로 저장되고, 게시 시각(testSlot 10/30)이 지나도 그대로다
      const cut = await addSlot(tx, shop, '14:00', '15:00', { status: 'scheduled' });
      const perm = await addSlot(tx, shop, '14:00', '15:00', { status: 'scheduled' });

      expect(
        await acquireHold(tx, { slotId: cut, customerId: a.customerId, now: NOW }),
      ).toMatchObject({
        ok: true,
      });
      // 홀딩은 상태를 바꾸지 않는다(이 테스트의 전제)
      expect(await statusOf(tx, cut)).toMatchObject({ status: 'scheduled' });
      expect(await acquireHold(tx, { slotId: perm, customerId: b.customerId, now: NOW })).toEqual({
        ok: false,
        code: 'HELD_BY_OTHER',
      });
    });
  });

  it('미리 올린 매물(DB는 게시예정, 게시 시각 지남)이 홀딩 중이면 같은 묶음 매물이 "다른 고객이 결제 중"이다(#764)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const [a, b] = [await createTestCustomer(tx), await createTestCustomer(tx)];
      await addSlot(tx, shop, '14:00', '15:00', {
        status: 'scheduled',
        holdCustomerId: a.customerId,
        holdExpiresAt: HOLD_END,
      });
      const perm = await addSlot(tx, shop, '14:00', '15:00', { status: 'scheduled' });
      const [row] = await tx
        .select({ held: sameTimeHeldSql(NOW, b.customerId) })
        .from(slots)
        .where(eq(slots.id, perm));
      expect(row.held).toBe(true);
    });
  });

  it('결제가 확정되면 같은 묶음의 판매 전 한 시술 매물을 같은 시간 예약으로 마감하고, 다른 디자이너 매물은 그대로다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const { customerId } = await createTestCustomer(tx);
      const held = { holdCustomerId: customerId, holdExpiresAt: HOLD_END };
      const jisu = await addSlot(tx, shop, '10:00', '11:00', {
        ...(await designerNamed(tx, shop.shopId, '지수')),
        ...held,
      });
      const jisuLater = await addSlot(
        tx,
        shop,
        '10:30',
        '11:30',
        await designerNamed(tx, shop.shopId, '지수'),
      );
      const blank = await addSlot(tx, shop, '09:30', '10:30', { status: 'scheduled' });
      const minji = await addSlot(
        tx,
        shop,
        '10:00',
        '11:00',
        await designerNamed(tx, shop.shopId, '민지'),
      );
      const after = await addSlot(
        tx,
        shop,
        '11:00',
        '12:00',
        await designerNamed(tx, shop.shopId, '지수'),
      );

      const result = await confirmPaidOrder(tx, paid(await pendingOrder(tx, jisu, customerId)));
      expect(result).toMatchObject({ ok: true });
      expect(await statusOf(tx, jisu)).toEqual({ status: 'reserved', closeReason: null });
      for (const id of [jisuLater, blank]) {
        expect(await statusOf(tx, id)).toEqual({
          status: 'closed',
          closeReason: 'same_time_booked',
        });
      }
      expect(await statusOf(tx, minji)).toEqual({ status: 'published', closeReason: null });
      expect(await statusOf(tx, after)).toEqual({ status: 'published', closeReason: null });
    });
  });

  it('같은 묶음에 이미 예약이 있으면 늦게 온 결제는 확정하지 않는다(팔린 것과 같게 자동 취소)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const { customerId } = await createTestCustomer(tx);
      const late = await addSlot(tx, shop, '10:30', '11:30', {
        ...(await designerNamed(tx, shop.shopId, '지수')),
        holdCustomerId: customerId,
        holdExpiresAt: HOLD_END,
      });
      await addSlot(tx, shop, '10:00', '11:00', {
        status: 'reserved',
        ...(await designerNamed(tx, shop.shopId, '지수')),
      });
      expect(await confirmPaidOrder(tx, paid(await pendingOrder(tx, late, customerId)))).toEqual({
        ok: false,
        code: 'SLOT_SOLD',
      });
      expect(await statusOf(tx, late)).toEqual({ status: 'published', closeReason: null });
    });
  });

  it('같은 시간에 다른 디자이너의 예약이 있어도 결제를 확정한다(팔린 것으로 보고 자동 취소하지 않는다)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const { customerId } = await createTestCustomer(tx);
      const jisu = await addSlot(tx, shop, '10:30', '11:30', {
        ...(await designerNamed(tx, shop.shopId, '지수')),
        holdCustomerId: customerId,
        holdExpiresAt: HOLD_END,
      });
      await addSlot(tx, shop, '10:00', '11:00', {
        status: 'reserved',
        ...(await designerNamed(tx, shop.shopId, '민지')),
      });
      expect(
        await confirmPaidOrder(tx, paid(await pendingOrder(tx, jisu, customerId))),
      ).toMatchObject({ ok: true });
      expect(await statusOf(tx, jisu)).toEqual({ status: 'reserved', closeReason: null });
    });
  });

  it('손님이 취소하면 같이 마감된 매물을 다시 열고(다른 이유로 마감한 것은 빼고) 다시 연 시각을 예약과 매물에 남긴다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const { customerId } = await createTestCustomer(tx);
      const target = await bookedWithClosed(tx, shop, customerId);

      expect(await finishCancelRecord(tx, cancelInput(target, 'customer_cancel'))).toBe(true);
      expect(await statusOf(tx, target.reopenable)).toEqual({
        status: 'published',
        closeReason: null,
      });
      expect(await statusOf(tx, target.otherReason)).toEqual({
        status: 'closed',
        closeReason: 'other_channel',
      });
      // 다시 연 매물에만 다시 연 시각이 남는다(#750 12/11)
      expect(await reopenedAtOf(tx, target.reopenable)).toEqual(NOW);
      expect(await reopenedAtOf(tx, target.otherReason)).toBeNull();
      const [row] = await tx
        .select({ reopenedAt: reservations.sameTimeReopenedAt })
        .from(reservations)
        .where(eq(reservations.id, target.reservation.id));
      expect(row.reopenedAt).toEqual(NOW);
    });
  });

  it('마감돼 있는 사이 숨긴 디자이너의 매물은 다시 열지 않고, 원장님 사정 취소 뒤 [다시 열기]에서도 세지 않는다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const { customerId } = await createTestCustomer(tx);
      const gone = await createTestDesigner(tx, shop.shopId, '민지', { hiddenAt: NOW });
      const staying = await createTestDesigner(tx, shop.shopId, '수진');
      for (const reason of ['customer_cancel', 'owner_fault'] as const) {
        const target = await bookedWithClosed(tx, shop, customerId);
        const closed = {
          status: 'closed' as const,
          closeReason: 'same_time_booked',
          closedAt: NOW,
        };
        const minji = await addSlot(tx, shop, '10:00', '11:00', {
          ...closed,
          designerName: '민지',
          designerId: gone,
        });
        const sujin = await addSlot(tx, shop, '10:00', '11:00', {
          ...closed,
          designerName: '수진',
          designerId: staying,
        });
        expect(await finishCancelRecord(tx, cancelInput(target, reason))).toBe(true);
        if (reason === 'owner_fault') {
          const ids = { reservationId: target.reservation.id, shopId: shop.shopId, now: NOW };
          // 이름 없는 매물과 수진 매물 둘이다(민지 매물은 세지 않는다)
          expect(await readSameTimeReopen(tx, ids)).toMatchObject({ slotCount: 2 });
          expect(await reopenSameTimeAfterOwnerFault(tx, ids)).toMatchObject({ slotCount: 2 });
        }
        expect(await statusOf(tx, minji)).toEqual({
          status: 'closed',
          closeReason: 'same_time_booked',
        });
        expect(await statusOf(tx, sujin)).toEqual({ status: 'published', closeReason: null });
        // 다음 차례가 이번에 다시 연 매물의 영향을 받지 않게 비운다
        await tx
          .update(slots)
          .set({ status: 'closed', closeReason: 'other', closedAt: NOW })
          .where(inArray(slots.id, [target.reopenable, sujin, minji]));
      }
    });
  });

  it('마감돼 있는 사이 디자이너 이름을 바꿨으면 다시 연 매물은 지금 이름이고, 마감된 매물은 그때 이름 그대로다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const { customerId } = await createTestCustomer(tx);
      const target = await bookedWithClosed(tx, shop, customerId);
      // 두 매물에는 예전 이름(민지)이 남아 있고 디자이너 목록의 이름은 '민지 원장'이다
      const designerId = await createTestDesigner(tx, shop.shopId, '민지 원장');
      await tx
        .update(slots)
        .set({ designerName: '민지', designerId })
        .where(inArray(slots.id, [target.reopenable, target.otherReason]));

      expect(await finishCancelRecord(tx, cancelInput(target, 'customer_cancel'))).toBe(true);
      const names = await tx
        .select({ id: slots.id, name: slots.designerName, designerId: slots.designerId })
        .from(slots)
        .where(inArray(slots.id, [target.reopenable, target.otherReason]));
      expect(new Map(names.map((row) => [row.id, row.name]))).toEqual(
        new Map([
          [target.reopenable, '민지 원장'],
          [target.otherReason, '민지'],
        ]),
      );
      expect(names.every((row) => row.designerId === designerId)).toBe(true);
    });
  });

  it('원장님 사정 취소는 저절로 열지 않고, 시작 전 [다시 열기]를 누를 때 한 번만 연다(다른 샵·시작 지남은 안 된다)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const other = await createTestShop(tx, { status: 'approved' });
      const { customerId } = await createTestCustomer(tx);
      const target = await bookedWithClosed(tx, shop, customerId);
      const ids = { reservationId: target.reservation.id, shopId: shop.shopId };

      expect(await finishCancelRecord(tx, cancelInput(target, 'owner_fault'))).toBe(true);
      expect(await statusOf(tx, target.reopenable)).toEqual({
        status: 'closed',
        closeReason: 'same_time_booked',
      });
      expect(await reopenedAtOf(tx, target.reopenable)).toBeNull();
      expect(await readSameTimeReopen(tx, { ...ids, shopId: other.shopId, now: NOW })).toEqual({
        status: 'not_owner_fault',
      });
      expect(await readSameTimeReopen(tx, { ...ids, now: at('10:00') })).toEqual({
        status: 'started',
      });
      expect(await readSameTimeReopen(tx, { ...ids, now: NOW })).toEqual({
        status: 'available',
        slotCount: 1,
        windowCount: 0,
      });

      expect(await reopenSameTimeAfterOwnerFault(tx, { ...ids, now: NOW })).toEqual({
        status: 'reopened',
        slotCount: 1,
        windowCount: 0,
      });
      expect(await statusOf(tx, target.reopenable)).toEqual({
        status: 'published',
        closeReason: null,
      });
      expect(await reopenedAtOf(tx, target.reopenable)).toEqual(NOW);
      expect(await reopenSameTimeAfterOwnerFault(tx, { ...ids, now: NOW })).toEqual({
        status: 'done',
      });
    });
  });
});
