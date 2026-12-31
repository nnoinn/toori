// 시간대 [예약하기] 홀딩 저장(acquireWindowHold)과 결제 없이 끝난 칸 닫기(closeStaleWindowHolds)를 실제 DB(TEST_DATABASE_URL이
// 있을 때만)로 확인한다 (#308 ③). 함수 결과를 실패 코드로 바꾸는 것은 windows.test.ts가 본다.

import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { menus, orders, slotHoldLogs, slots, slotWindowBlocks, slotWindows } from '@/db/schema';
import { acquireHold, releaseMyHold } from '@/server/payments/hold-store';
import { readSameTimeReopen, reopenSameTimeAfterOwnerFault } from '@/server/slots/same-time';

import {
  createTestCustomer,
  createTestReservation,
  createTestShop,
  designerNamed,
  type TestShop,
  testSlot,
} from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../tests/db/test-db';
import { acquireWindowHold, holdsWindowSlot } from './hold-store';
import { closeStaleWindowHolds, insertSlotWindows } from './store';

/** 'HH:MM'(2026-11-01, 한국 시간, fixtures testSlot과 같은 날) */
const at = (hm: string) => new Date(`2026-11-01T${hm}:00+09:00`);
const NOW = at('09:00');
const MINUTE = 60 * 1000;
const later = (minutes: number) => new Date(NOW.getTime() + minutes * MINUTE);
const PUBLISHED_AT = new Date('2026-10-30T10:00:00+09:00');

/** 13:00~18:00 게시중 시간대, 샵의 커트(60분)를 30%(20,000원 → 14,000원)로 올린다 */
async function addWindow(tx: TestTx, shop: TestShop, extra: { newCustomerOnly?: boolean } = {}) {
  const [window] = await insertSlotWindows(tx, {
    shopId: shop.shopId,
    createdBy: shop.createdBy,
    newCustomerOnly: extra.newCustomerOnly ?? false,
    windows: [
      { start: at('13:00'), end: at('18:00'), publishAt: PUBLISHED_AT, status: 'published' },
    ],
    menus: [
      {
        menuId: shop.menuId,
        serviceType: 'cut',
        menuName: '커트',
        menuDescription: null,
        listPrice: 20_000,
        durationMinutes: 60,
        discountRate: 30,
        salePrice: 14_000,
      },
    ],
  });
  return window.id;
}

/** 결제 대기 주문(결제창을 연 뒤 결과가 아직 정해지지 않음) */
async function addPendingOrder(tx: TestTx, slotId: string, customerId: string) {
  await tx.insert(orders).values({
    paymentId: `test_${crypto.randomUUID()}`,
    slotId,
    customerId,
    salePrice: 14_000,
    amount: 14_000,
    refundPolicyVersion: 'test',
    refundPolicyAgreedAt: NOW,
    status: 'pending',
  });
}

async function slotRow(tx: TestTx, slotId: string) {
  const [row] = await tx.select().from(slots).where(eq(slots.id, slotId));
  return row;
}

/** 13:00~18:00 게시중 시간대에 지수 커트(샵의 메뉴)·민지 커트를 같이 올린다(S-110 2-2, 시간대 하나에 여러 디자이너) */
async function addDesignerWindow(tx: TestTx, shop: TestShop) {
  const [minjiMenu] = await tx
    .insert(menus)
    .values({
      shopId: shop.shopId,
      serviceType: 'cut',
      name: '민지 커트',
      listPrice: 20_000,
      durationMinutes: 60,
      sortOrder: 2,
      ...(await designerNamed(tx, shop.shopId, '민지')),
    })
    .returning({ id: menus.id });
  const cut = async (menuId: string, menuName: string, designerName: string) => ({
    menuId,
    serviceType: 'cut' as const,
    menuName,
    menuDescription: null,
    listPrice: 20_000,
    durationMinutes: 60,
    discountRate: 30,
    salePrice: 14_000,
    ...(await designerNamed(tx, shop.shopId, designerName)),
  });
  const [window] = await insertSlotWindows(tx, {
    shopId: shop.shopId,
    createdBy: shop.createdBy,
    newCustomerOnly: false,
    windows: [
      { start: at('13:00'), end: at('18:00'), publishAt: PUBLISHED_AT, status: 'published' },
    ],
    menus: [
      await cut(shop.menuId, '지수 커트', '지수'),
      await cut(minjiMenu.id, '민지 커트', '민지'),
    ],
  });
  return { windowId: window.id, jisuMenuId: shop.menuId, minjiMenuId: minjiMenu.id };
}

describeDb('시간대 [예약하기] 홀딩과 결제 없이 끝난 칸 닫기 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('같은 묶음 디자이너의 결제 중·원장님 사정 취소 시간만 막고, 다른 디자이너 서비스는 같은 시간에 홀딩된다(S-110 2-2)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const [a, b, c, d] = [
        await createTestCustomer(tx),
        await createTestCustomer(tx),
        await createTestCustomer(tx),
        await createTestCustomer(tx),
      ];
      const { windowId, jisuMenuId, minjiMenuId } = await addDesignerWindow(tx, shop);
      const hold = (customerId: string, menuId: string, start: string) =>
        acquireWindowHold(tx, { windowId, menuId, startAt: at(start), customerId, now: NOW });

      // 지수 14시를 잡으면 지수 14:30은 막히고, 민지는 같은 14시도 된다
      expect(await hold(a.customerId, jisuMenuId, '14:00')).toMatchObject({ ok: true });
      expect(await hold(b.customerId, jisuMenuId, '14:30')).toEqual({
        ok: false,
        code: 'TIME_TAKEN',
      });
      expect(await hold(b.customerId, minjiMenuId, '14:00')).toMatchObject({ ok: true });

      // 지수의 16시 예약을 원장님 사정으로 취소하면, [다시 열기] 전까지 지수 서비스만 그 시간이 막힌다
      const cancelled = await createTestReservation(
        tx,
        shop,
        d.customerId,
        '16:00',
        '17:00',
        'cancelled',
        {
          cancelActor: 'owner_fault',
          cancelledAt: NOW,
        },
      );
      await tx
        .update(slots)
        .set(await designerNamed(tx, shop.shopId, '지수'))
        .where(eq(slots.id, cancelled.slot.id));
      expect(await hold(c.customerId, jisuMenuId, '16:00')).toEqual({
        ok: false,
        code: 'TIME_TAKEN',
      });
      expect(await hold(c.customerId, minjiMenuId, '16:00')).toMatchObject({ ok: true });

      // [다시 열기]: 막힌 시간대 하나를 알리고, 누르면 풀린다
      const ids = { reservationId: cancelled.reservation.id, shopId: shop.shopId, now: NOW };
      expect(await readSameTimeReopen(tx, ids)).toEqual({
        status: 'available',
        slotCount: 0,
        windowCount: 1,
      });
      expect(await reopenSameTimeAfterOwnerFault(tx, ids)).toEqual({
        status: 'reopened',
        slotCount: 0,
        windowCount: 1,
      });
      expect(await hold(d.customerId, jisuMenuId, '16:00')).toMatchObject({ ok: true });
    });
  });

  it('미리 올린 한 시술 매물(DB는 게시예정, 게시 시각 지남)이 결제 중이면 같은 디자이너 시간대에서 그 시간이 막힌다(#765)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const [a, b] = [await createTestCustomer(tx), await createTestCustomer(tx)];
      const { windowId, jisuMenuId, minjiMenuId } = await addDesignerWindow(tx, shop);
      const [permMenu] = await tx
        .insert(menus)
        .values({
          shopId: shop.shopId,
          serviceType: 'perm',
          name: '지수 펌',
          listPrice: 50_000,
          durationMinutes: 60,
          sortOrder: 3,
          ...(await designerNamed(tx, shop.shopId, '지수')),
        })
        .returning({ id: menus.id });
      // 시작 48시간 전보다 일찍 올려 scheduled로 저장됐고, 게시 시각(testSlot 10/30)이 지나 손님 A가 홀딩 중이다
      await tx.insert(slots).values(
        testSlot(shop, '15:00', '16:00', {
          menuId: permMenu.id,
          ...(await designerNamed(tx, shop.shopId, '지수')),
          status: 'scheduled',
          holdCustomerId: a.customerId,
          holdExpiresAt: later(10),
        }),
      );
      const hold = (menuId: string) =>
        acquireWindowHold(tx, {
          windowId,
          menuId,
          startAt: at('15:00'),
          customerId: b.customerId,
          now: NOW,
        });
      expect(await hold(jisuMenuId)).toEqual({ ok: false, code: 'TIME_TAKEN' });
      // 다른 디자이너는 같은 시간도 된다
      expect(await hold(minjiMenuId)).toMatchObject({ ok: true });
    });
  });

  it('원장님이 부분 마감(S-210)으로 막은 시간은 그 디자이너와 이름이 빈 서비스만 TIME_TAKEN이고, 이름이 빈 줄은 모든 서비스를 막는다. 다른 시간대에 막은 시간은 보지 않는다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const [a, b] = [await createTestCustomer(tx), await createTestCustomer(tx)];
      const { windowId, jisuMenuId, minjiMenuId } = await addDesignerWindow(tx, shop);
      // 같은 시간의 다른 시간대(수아). 여기에 막은 시간은 지수·민지 시간대에 영향을 주지 않는다(시간대마다 기록, #707 🟡)
      const [suaMenu] = await tx
        .insert(menus)
        .values({
          shopId: shop.shopId,
          serviceType: 'cut',
          name: '수아 커트',
          listPrice: 20_000,
          durationMinutes: 60,
          sortOrder: 3,
          ...(await designerNamed(tx, shop.shopId, '수아')),
        })
        .returning({ id: menus.id });
      const [suaWindow] = await insertSlotWindows(tx, {
        shopId: shop.shopId,
        createdBy: shop.createdBy,
        newCustomerOnly: false,
        windows: [
          { start: at('13:00'), end: at('18:00'), publishAt: PUBLISHED_AT, status: 'published' },
        ],
        menus: [
          {
            menuId: suaMenu.id,
            serviceType: 'cut',
            menuName: '수아 커트',
            menuDescription: null,
            listPrice: 20_000,
            durationMinutes: 60,
            discountRate: 30,
            salePrice: 14_000,
            ...(await designerNamed(tx, shop.shopId, '수아')),
          },
        ],
      });
      const block = async (window: string, name: string | null, start: string, end: string) => ({
        windowId: window,
        ...(await designerNamed(tx, shop.shopId, name)),
        startAt: at(start),
        endAt: at(end),
        createdBy: shop.createdBy,
      });
      await tx
        .insert(slotWindowBlocks)
        .values([
          await block(windowId, '지수', '14:00', '15:00'),
          await block(windowId, null, '16:00', '17:00'),
          await block(suaWindow.id, null, '13:00', '18:00'),
        ]);
      const hold = (customerId: string, menuId: string, start: string) =>
        acquireWindowHold(tx, { windowId, menuId, startAt: at(start), customerId, now: NOW });
      const taken = { ok: false, code: 'TIME_TAKEN' };

      // 지수 14~15시를 막으면 지수는 14:00·13:30(14:30까지라 겹침)이 막히고, 민지는 14시도 된다
      expect(await hold(a.customerId, jisuMenuId, '14:00')).toEqual(taken);
      expect(await hold(a.customerId, jisuMenuId, '13:30')).toEqual(taken);
      expect(await hold(a.customerId, minjiMenuId, '14:00')).toMatchObject({ ok: true });
      // 이름이 빈 줄(16~17시)은 모든 서비스를 막는다
      expect(await hold(b.customerId, jisuMenuId, '16:00')).toEqual(taken);
      expect(await hold(b.customerId, minjiMenuId, '16:30')).toEqual(taken);
      // 수아 시간대를 통째로 막아도 이 시간대의 13시는 그대로다
      expect(await hold(b.customerId, jisuMenuId, '13:00')).toMatchObject({ ok: true });
    });
  });

  it('고른 서비스·시작 시각으로 시간대 안에 매물 한 칸을 만들어 10분 홀딩한다(올릴 때 값, 시간대를 올린 원장님)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const { customerId } = await createTestCustomer(tx);
      const windowId = await addWindow(tx, shop);

      const held = await acquireWindowHold(tx, {
        windowId,
        menuId: shop.menuId,
        startAt: at('14:00'),
        customerId,
        now: NOW,
      });
      expect(held).toEqual({ ok: true, slotId: expect.any(String), holdExpiresAt: later(10) });
      expect(await slotRow(tx, (held as { slotId: string }).slotId)).toMatchObject({
        shopId: shop.shopId,
        windowId,
        menuId: shop.menuId,
        serviceType: 'cut',
        menuName: '커트',
        listPrice: 20_000,
        durationMinutes: 60,
        discountRate: 30,
        salePrice: 14_000,
        newCustomerOnly: false,
        startAt: at('14:00'),
        endAt: at('15:00'),
        publishAt: PUBLISHED_AT,
        status: 'published',
        holdCustomerId: customerId,
        holdExpiresAt: later(10),
        createdBy: shop.createdBy,
      });
    });
  });

  it('시간대 홀딩도 홀딩 기록(X-305)에 시간대와 함께 한 줄을 남기고, 다시 눌러도 더하지 않으며, 그만두면 released로 끝난다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const { customerId } = await createTestCustomer(tx);
      const windowId = await addWindow(tx, shop);
      const hold = (now: Date) =>
        acquireWindowHold(tx, {
          windowId,
          menuId: shop.menuId,
          startAt: at('14:00'),
          customerId,
          now,
        });
      const logs = () =>
        tx
          .select({
            slotId: slotHoldLogs.slotId,
            windowId: slotHoldLogs.windowId,
            startedAt: slotHoldLogs.startedAt,
            expiresAt: slotHoldLogs.expiresAt,
            endedAt: slotHoldLogs.endedAt,
            endReason: slotHoldLogs.endReason,
          })
          .from(slotHoldLogs)
          .where(eq(slotHoldLogs.windowId, windowId));

      const first = await hold(NOW);
      const slotId = (first as { slotId: string }).slotId;
      await hold(later(3));
      const started = { slotId, windowId, startedAt: NOW, expiresAt: later(10) };
      expect(await logs()).toEqual([{ ...started, endedAt: null, endReason: null }]);

      expect(await releaseMyHold(tx, { slotId, customerId, now: later(5) })).toBe(true);
      expect(await logs()).toEqual([{ ...started, endedAt: later(5), endReason: 'released' }]);
    });
  });

  it('같은 서비스·시각을 다시 누르면 그 홀딩 그대로, 다른 시각은 ALREADY_HOLDING(한 사람은 하나만)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const { customerId } = await createTestCustomer(tx);
      const windowId = await addWindow(tx, shop);
      const hold = (startAt: Date, now: Date) =>
        acquireWindowHold(tx, { windowId, menuId: shop.menuId, startAt, customerId, now });

      const first = await hold(at('14:00'), NOW);
      expect(await hold(at('14:00'), later(3))).toEqual(first);
      const slotId = (first as { slotId: string }).slotId;
      expect(await hold(at('16:00'), later(3))).toEqual({
        ok: false,
        code: 'ALREADY_HOLDING',
        heldSlotId: slotId,
      });
      const inWindow = await tx.select().from(slots).where(eq(slots.windowId, windowId));
      expect(inWindow.map((row) => row.id)).toEqual([slotId]);
    });
  });

  it('holdsWindowSlot은 살아 있는 내 홀딩이 바로 그 시간대·서비스·시각일 때만 true(#1053)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const { customerId } = await createTestCustomer(tx);
      const other = await createTestCustomer(tx);
      const windowId = await addWindow(tx, shop);
      const wanted = { windowId, menuId: shop.menuId, startAt: at('14:00'), customerId, now: NOW };
      expect(await holdsWindowSlot(tx, wanted)).toBe(false);

      const held = await acquireWindowHold(tx, wanted);
      if (!held.ok) throw new Error('홀딩 실패');
      expect(await holdsWindowSlot(tx, { ...wanted, now: later(9) })).toBe(true);

      // 홀딩이 끝난 순간, 다른 시각·서비스·시간대, 다른 손님
      expect(await holdsWindowSlot(tx, { ...wanted, now: later(10) })).toBe(false);
      expect(await holdsWindowSlot(tx, { ...wanted, startAt: at('16:00') })).toBe(false);
      expect(await holdsWindowSlot(tx, { ...wanted, menuId: crypto.randomUUID() })).toBe(false);
      expect(await holdsWindowSlot(tx, { ...wanted, windowId: crypto.randomUUID() })).toBe(false);
      expect(await holdsWindowSlot(tx, { ...wanted, customerId: other.customerId })).toBe(false);
      // 이미 예약된 칸은 홀딩 값이 남아 있어도 결제 중이 아니다
      await tx.update(slots).set({ status: 'reserved' }).where(eq(slots.id, held.slotId));
      expect(await holdsWindowSlot(tx, { ...wanted, now: later(9) })).toBe(false);
    });
  });

  it('다른 손님이 잡은 시간과 겹치거나, 30분 단위가 아니거나, 끝이 시간대를 넘거나, 시작까지 20분이 남지 않으면(#931) TIME_TAKEN', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const a = await createTestCustomer(tx);
      const b = await createTestCustomer(tx);
      const windowId = await addWindow(tx, shop);
      const hold = (customerId: string, startAt: Date, now = NOW) =>
        acquireWindowHold(tx, { windowId, menuId: shop.menuId, startAt, customerId, now });

      expect((await hold(a.customerId, at('14:00'))).ok).toBe(true);
      for (const startAt of [at('14:30'), at('14:10'), at('17:30')]) {
        expect(await hold(b.customerId, startAt)).toEqual({ ok: false, code: 'TIME_TAKEN' });
      }
      expect((await hold(b.customerId, at('15:00'))).ok).toBe(true);
      // 13시는 12시 39분까지만 새로 고를 수 있다(앞의 두 홀딩은 이미 끝난 시각이다)
      for (const now of [at('12:40'), at('13:00')]) {
        expect(await hold(b.customerId, at('13:00'), now)).toEqual({
          ok: false,
          code: 'TIME_TAKEN',
        });
      }
      expect((await hold(b.customerId, at('13:00'), at('12:39'))).ok).toBe(true);
    });
  });

  it('결제 없이 홀딩이 끝난 칸은 다른 손님이 고를 때 마감(hold_released)으로 닫고 그 시간을 판다. 결제 대기 주문이 있으면 닫지 않는다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const a = await createTestCustomer(tx);
      const b = await createTestCustomer(tx);
      const c = await createTestCustomer(tx);
      const d = await createTestCustomer(tx);
      const windowId = await addWindow(tx, shop);
      const hold = (customerId: string, startAt: Date, now: Date) =>
        acquireWindowHold(tx, { windowId, menuId: shop.menuId, startAt, customerId, now });

      const expired = (await hold(a.customerId, at('14:00'), NOW)) as { slotId: string };
      const paying = (await hold(c.customerId, at('16:00'), NOW)) as { slotId: string };
      await addPendingOrder(tx, paying.slotId, c.customerId);

      expect((await hold(b.customerId, at('14:00'), later(11))).ok).toBe(true);
      expect(await slotRow(tx, expired.slotId)).toMatchObject({
        status: 'closed',
        closeReason: 'hold_released',
        closedAt: later(11),
      });
      // 결제는 했는데 확인이 늦을 수 있어서 결과가 나올 때까지 그 시간을 막는다
      expect(await hold(d.customerId, at('16:00'), later(11))).toEqual({
        ok: false,
        code: 'TIME_TAKEN',
      });
      expect(await slotRow(tx, paying.slotId)).toMatchObject({ status: 'published' });
    });
  });

  it('10분이 끝난 시간대 칸은 한 시술 매물처럼 다시 잡지 못한다. 그 사이 원장님이 막은 시간에 예약이 들어오지 않는다(#1189)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const [me, other] = [await createTestCustomer(tx), await createTestCustomer(tx)];
      const windowId = await addWindow(tx, shop);
      const pick = (customerId: string, start: string, now: Date) =>
        acquireWindowHold(tx, {
          windowId,
          menuId: shop.menuId,
          startAt: at(start),
          customerId,
          now,
        });
      const cell = (await pick(me.customerId, '15:00', NOW)) as { slotId: string };
      const holdAgain = (customerId: string, now: Date) =>
        acquireHold(tx, { slotId: cell.slotId, customerId, now });
      const refused = { ok: false, code: 'SLOT_NOT_AVAILABLE' };

      // 결제 중인 동안 원장님이 14~16시를 부분 마감한다(결제 중인 칸은 남는다)
      await tx.insert(slotWindowBlocks).values({
        windowId,
        startAt: at('14:00'),
        endAt: at('16:00'),
        createdBy: shop.createdBy,
      });
      // 10분 안의 내 홀딩은 그대로 이어지고 시간이 늘지 않는다
      expect(await holdAgain(me.customerId, later(9))).toEqual({
        ok: true,
        holdExpiresAt: later(10),
      });

      // 정리 작업이 닫기 전이라 칸은 아직 게시중이지만, 나도 다른 손님도 다시 잡지 못한다
      const before = await slotRow(tx, cell.slotId);
      expect(before).toMatchObject({ status: 'published', holdExpiresAt: later(10) });
      expect(await holdAgain(me.customerId, later(10))).toEqual(refused);
      expect(await holdAgain(other.customerId, later(10))).toEqual(refused);
      expect(await slotRow(tx, cell.slotId)).toEqual(before);
      // 홀딩 기록도 처음 한 줄 그대로다
      const logs = await tx.select().from(slotHoldLogs).where(eq(slotHoldLogs.slotId, cell.slotId));
      expect(logs).toHaveLength(1);

      // 시간대에서 다시 고르면 막은 시간은 안 되고, 막지 않은 시간은 된다
      expect(await pick(me.customerId, '15:00', later(11))).toEqual({
        ok: false,
        code: 'TIME_TAKEN',
      });
      expect(await pick(me.customerId, '16:00', later(11))).toMatchObject({ ok: true });
    });
  });

  it('막지 않은 시간이어도 10분이 끝난 시간대 칸은 다시 잡지 못하고, 시간대에서 고르면 새 칸으로 잡힌다(#1189)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const { customerId } = await createTestCustomer(tx);
      const windowId = await addWindow(tx, shop);
      const pick = (now: Date) =>
        acquireWindowHold(tx, {
          windowId,
          menuId: shop.menuId,
          startAt: at('15:00'),
          customerId,
          now,
        });
      const cell = (await pick(NOW)) as { slotId: string };
      expect(await acquireHold(tx, { slotId: cell.slotId, customerId, now: later(11) })).toEqual({
        ok: false,
        code: 'SLOT_NOT_AVAILABLE',
      });
      const again = await pick(later(11));
      expect(again).toMatchObject({ ok: true, holdExpiresAt: later(21) });
      expect((again as { slotId: string }).slotId).not.toBe(cell.slotId);
    });
  });

  it('볼 수 없는 시간대(마감·게시 전·승인 안 된 샵)와 시간대에 없는 서비스는 SLOT_NOT_AVAILABLE, 신규 고객 전용은 그 샵 이력이 있으면 NEW_CUSTOMER_ONLY', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const pending = await createTestShop(tx, { status: 'pending' });
      const fresh = await createTestCustomer(tx);
      const visited = await createTestCustomer(tx);
      await createTestReservation(tx, shop, visited.customerId, '09:00', '10:00', 'completed');
      const hold = (windowId: string, customerId: string, menuId = shop.menuId) =>
        acquireWindowHold(tx, { windowId, menuId, startAt: at('14:00'), customerId, now: NOW });
      const notAvailable = { ok: false, code: 'SLOT_NOT_AVAILABLE' };

      const onlyNew = await addWindow(tx, shop, { newCustomerOnly: true });
      expect(await hold(onlyNew, fresh.customerId, crypto.randomUUID())).toEqual(notAvailable);
      expect(await hold(onlyNew, visited.customerId)).toEqual({
        ok: false,
        code: 'NEW_CUSTOMER_ONLY',
      });
      expect((await hold(onlyNew, fresh.customerId)).ok).toBe(true);

      const other = await createTestCustomer(tx);
      await tx
        .update(slotWindows)
        .set({ status: 'closed', closeReason: 'mistake', closedAt: NOW })
        .where(eq(slotWindows.id, onlyNew));
      expect(await hold(onlyNew, other.customerId)).toEqual(notAvailable);

      // 같은 샵에는 결제 중인 칸(14:00)이 있어서 겹치는 시간대를 새로 올릴 수 없다. 다른 샵에 올린다
      const another = await createTestShop(tx, { status: 'approved' });
      const notYet = await addWindow(tx, another);
      await tx
        .update(slotWindows)
        .set({ status: 'scheduled', publishAt: later(30) })
        .where(eq(slotWindows.id, notYet));
      expect(await hold(notYet, other.customerId, another.menuId)).toEqual(notAvailable);
      expect(await hold(await addWindow(tx, pending), other.customerId, pending.menuId)).toEqual(
        notAvailable,
      );
      expect(await hold(crypto.randomUUID(), other.customerId)).toEqual(notAvailable);
    });
  });

  it('결제 정리 작업: 결제 없이 홀딩이 끝난 시간대 칸만 닫고, 홀딩 중·결제 대기 주문·예약됨·한 시술 매물은 그대로', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const { customerId } = await createTestCustomer(tx);
      const windowId = await addWindow(tx, shop);
      const insert = async (
        start: string,
        end: string,
        extra: Partial<typeof slots.$inferInsert>,
      ) => {
        const [row] = await tx
          .insert(slots)
          .values(testSlot(shop, start, end, extra))
          .returning({ id: slots.id });
        return row.id;
      };
      const inWindow = { windowId, holdCustomerId: customerId };
      const expired = await insert('13:00', '14:00', { ...inWindow, holdExpiresAt: later(-1) });
      const holding = await insert('14:00', '15:00', { ...inWindow, holdExpiresAt: later(5) });
      const paying = await insert('15:00', '16:00', { ...inWindow, holdExpiresAt: later(-1) });
      await addPendingOrder(tx, paying, customerId);
      const reserved = await insert('16:00', '17:00', { windowId, status: 'reserved' });
      // 한 시술 매물은 홀딩이 끝나도 그대로 게시중이다(다른 손님이 홀딩할 수 있다)
      const single = await insert('10:00', '11:00', {
        holdCustomerId: customerId,
        holdExpiresAt: later(-1),
      });

      expect(await closeStaleWindowHolds(tx, { now: NOW })).toContainEqual({
        slotId: expired,
        windowId,
      });
      const statuses = await tx
        .select({ id: slots.id, status: slots.status, closeReason: slots.closeReason })
        .from(slots)
        .where(eq(slots.shopId, shop.shopId));
      expect(new Map(statuses.map((row) => [row.id, [row.status, row.closeReason]]))).toEqual(
        new Map([
          [expired, ['closed', 'hold_released']],
          [holding, ['published', null]],
          [paying, ['published', null]],
          [reserved, ['reserved', null]],
          [single, ['published', null]],
        ]),
      );
      // 다시 불러도 같은 결과(이미 닫은 칸은 다시 닫지 않는다)
      expect(await closeStaleWindowHolds(tx, { now: NOW, windowId })).toEqual([]);
    });
  });
});
