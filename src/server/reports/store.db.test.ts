// 신고(C-311) 저장·조회를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// 기댓값의 근거: docs/stage3-spec.md C-311(같은 사람이 같은 대상을 다시 신고할 수 없다 🟡), docs/schema-v1.md reports(#616),
// #684(신고할 수 있는 대상: 그 고객이 상세를 볼 수 있는 것)

import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { reports, slots } from '@/db/schema';

import {
  createTestCustomer,
  createTestReservation,
  createTestShop,
  createTestUser,
  testSlot,
} from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../tests/db/test-db';
import { insertSlotWindows } from '../slot-windows/store';
import { hasReport, insertReport, readReportableTarget } from './store';

const at = (hm: string) => new Date(`2026-11-01T${hm}:00+09:00`);
const NOW = at('12:00');

type Shop = Awaited<ReturnType<typeof createTestShop>>;

async function addWindow(
  tx: TestTx,
  shop: Shop,
  hours: [string, string],
  extra: { publishAt?: Date; status?: 'published' | 'scheduled' } = {},
) {
  const [window] = await insertSlotWindows(tx, {
    shopId: shop.shopId,
    createdBy: shop.createdBy,
    newCustomerOnly: false,
    windows: [
      {
        start: at(hours[0]),
        end: at(hours[1]),
        publishAt: extra.publishAt ?? at('08:00'),
        status: extra.status ?? 'published',
      },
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

describeDb('신고 저장·조회 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('매물·샵은 그 고객이 상세를 볼 수 있을 때만 신고할 수 있다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const pendingShop = await createTestShop(tx, { status: 'pending' });
      const fresh = await createTestCustomer(tx);
      const regular = await createTestCustomer(tx);
      await createTestReservation(tx, shop, regular.customerId, '09:00', '10:00', 'completed', {
        visitResult: 'visited',
      });
      // 매물과 겹치지 않는 시간대(겹침 제약)
      const windowId = await addWindow(tx, shop, ['20:00', '23:00']);
      const [published, reserved, notYet, dueScheduled, inPending, inWindow, newOnly] = await tx
        .insert(slots)
        .values([
          testSlot(shop, '13:00', '14:00'),
          testSlot(shop, '14:00', '15:00', { status: 'reserved' }),
          testSlot(shop, '15:00', '16:00', { status: 'scheduled', publishAt: at('12:30') }),
          testSlot(shop, '16:00', '17:00', { status: 'scheduled', publishAt: at('12:00') }),
          testSlot(pendingShop, '13:00', '14:00'),
          testSlot(shop, '20:00', '21:00', { windowId, status: 'reserved' }),
          testSlot(shop, '19:00', '20:00', { newCustomerOnly: true }),
        ])
        .returning({ id: slots.id });
      const target = (kind: 'slot' | 'shop', id: string, customerId = fresh.customerId) =>
        readReportableTarget(tx, { target: { kind, id }, customerId, now: NOW });
      const slotRow = (slotId: string) => ({ shopId: shop.shopId, slotId, windowId: null });

      // 게시 뒤 매물(예약됨 포함, 게시 시각이 된 게시예정 포함)은 그 샵과 함께 돌려준다
      expect(await target('slot', published.id)).toEqual(slotRow(published.id));
      expect(await target('slot', reserved.id)).toEqual(slotRow(reserved.id));
      expect(await target('slot', dueScheduled.id)).toEqual(slotRow(dueScheduled.id));
      // 게시 전, 승인 안 된 샵, 시간대 안에서 만든 매물, 없는 매물은 신고할 수 없다
      expect(await target('slot', notYet.id)).toBeNull();
      expect(await target('slot', inPending.id)).toBeNull();
      expect(await target('slot', inWindow.id)).toBeNull();
      expect(await target('slot', crypto.randomUUID())).toBeNull();
      // 신규 고객 전용은 그 샵 이력이 없는 고객만
      expect(await target('slot', newOnly.id)).toEqual(slotRow(newOnly.id));
      expect(await target('slot', newOnly.id, regular.customerId)).toBeNull();
      // 샵은 승인된 샵만
      expect(await target('shop', shop.shopId)).toEqual({
        shopId: shop.shopId,
        slotId: null,
        windowId: null,
      });
      expect(await target('shop', pendingShop.shopId)).toBeNull();
    });
  });

  it('시간대는 시간대 상세가 그 고객에게 보여 줄 때만 신고할 수 있다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const pendingShop = await createTestShop(tx, { status: 'pending' });
      const { customerId } = await createTestCustomer(tx);
      const open = await addWindow(tx, shop, ['13:00', '18:00']);
      const notYet = await addWindow(tx, shop, ['18:00', '21:00'], {
        status: 'scheduled',
        publishAt: at('12:30'),
      });
      const inPending = await addWindow(tx, pendingShop, ['13:00', '18:00']);
      const target = (id: string) =>
        readReportableTarget(tx, { target: { kind: 'window', id }, customerId, now: NOW });

      expect(await target(open)).toEqual({ shopId: shop.shopId, slotId: null, windowId: open });
      expect(await target(notYet)).toBeNull();
      expect(await target(inPending)).toBeNull();
    });
  });

  it('같은 고객은 같은 대상을 한 번만 신고하고(처리된 뒤에도), 샵 신고는 매물 신고와 따로다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const me = await createTestCustomer(tx);
      const other = await createTestCustomer(tx);
      const admin = await createTestUser(tx);
      const windowId = await addWindow(tx, shop, ['13:00', '18:00']);
      const [slot] = await tx
        .insert(slots)
        .values(testSlot(shop, '19:00', '20:00'))
        .returning({ id: slots.id });
      const report = (
        customerId: string,
        target: { slotId: string | null; windowId: string | null },
      ) =>
        insertReport(tx, {
          customerId,
          shopId: shop.shopId,
          ...target,
          reason: 'fake_info',
          memo: null,
        });
      const has = (customerId: string, kind: 'slot' | 'window' | 'shop', id: string) =>
        hasReport(tx, { customerId, target: { kind, id } });

      const first = await report(me.customerId, { slotId: slot.id, windowId: null });
      expect(first).toEqual({ reportId: expect.any(String), createdAt: expect.any(Date) });
      const [saved] = await tx.select().from(reports).where(eq(reports.id, first!.reportId));
      expect(saved).toMatchObject({
        customerId: me.customerId,
        shopId: shop.shopId,
        slotId: slot.id,
        windowId: null,
        reason: 'fake_info',
        memo: null,
        status: 'open',
        handledBy: null,
        handledAt: null,
      });
      expect(await has(me.customerId, 'slot', slot.id)).toBe(true);
      // 매물을 신고해도 샵·시간대 신고는 따로다
      expect(await has(me.customerId, 'shop', shop.shopId)).toBe(false);
      expect(await has(me.customerId, 'window', windowId)).toBe(false);

      // 같은 매물을 다시 신고하면 넣지 않는다. 운영자가 처리한 뒤에도 같다
      expect(await report(me.customerId, { slotId: slot.id, windowId: null })).toBeNull();
      await tx
        .update(reports)
        .set({ status: 'dismissed', handledBy: admin, handledAt: NOW })
        .where(eq(reports.id, first!.reportId));
      expect(await report(me.customerId, { slotId: slot.id, windowId: null })).toBeNull();

      // 샵·시간대 신고는 한 번씩 되고, 두 번째는 넣지 않는다
      expect(await report(me.customerId, { slotId: null, windowId: null })).not.toBeNull();
      expect(await report(me.customerId, { slotId: null, windowId: null })).toBeNull();
      expect(await report(me.customerId, { slotId: null, windowId })).not.toBeNull();
      expect(await report(me.customerId, { slotId: null, windowId })).toBeNull();
      expect(await has(me.customerId, 'shop', shop.shopId)).toBe(true);
      expect(await has(me.customerId, 'window', windowId)).toBe(true);

      // 다른 고객은 같은 대상을 신고할 수 있고, 내 신고가 그 고객의 "신고함"이 되지 않는다
      expect(await has(other.customerId, 'slot', slot.id)).toBe(false);
      expect(await report(other.customerId, { slotId: slot.id, windowId: null })).not.toBeNull();
    });
  });
});
