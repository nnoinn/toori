// 시간대 상세에서 빠져 있는 시각을 무엇이 막는지(selectBlockingSlots, #1012 SHOW-41) 실제 DB로 본다.
// TEST_DATABASE_URL이 있을 때만 돈다(PR 자동 검사). docs/tech-guide.md 3-4 "DB 테스트"

import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { menus, orders, slots, slotWindows } from '@/db/schema';
import { getSlotWindow } from '@/server/slot-windows';
import { insertSlotWindows } from '@/server/slot-windows/store';

import {
  createTestCustomer,
  createTestReservation,
  createTestShop,
  designerNamed,
  type TestShop,
  testSlot,
} from '../../../../../../tests/db/fixtures';
import {
  closeTestDb,
  describeDb,
  type TestTx,
  withRollback,
} from '../../../../../../tests/db/test-db';
import { selectBlockingSlots } from './queries';

type Db = Parameters<typeof getSlotWindow>[0];

/** 'HH:MM'(2026-11-01, 한국 시간, fixtures testSlot과 같은 날) */
const at = (hm: string) => new Date(`2026-11-01T${hm}:00+09:00`);
const NOW = at('09:00');
const LIVE = new Date(NOW.getTime() + 5 * 60_000);
const ENDED = new Date(NOW.getTime() - 1000);

/** 13:00~18:00 게시중 시간대. 지수 커트(샵의 첫 메뉴)와 민지 커트(각 60분) */
async function addWindow(tx: TestTx, shop: TestShop) {
  const minji = await designerNamed(tx, shop.shopId, '민지');
  const [minjiMenu] = await tx
    .insert(menus)
    .values({
      shopId: shop.shopId,
      serviceType: 'cut',
      name: '민지 커트',
      listPrice: 20_000,
      durationMinutes: 60,
      sortOrder: 1,
      ...minji,
    })
    .returning({ id: menus.id });
  const cut = (menuId: string, designer: typeof minji) => ({
    menuId,
    serviceType: 'cut' as const,
    menuName: '커트',
    menuDescription: null,
    listPrice: 20_000,
    durationMinutes: 60,
    discountRate: 30,
    salePrice: 14_000,
    ...designer,
  });
  const [window] = await insertSlotWindows(tx, {
    shopId: shop.shopId,
    createdBy: shop.createdBy,
    newCustomerOnly: false,
    windows: [
      {
        start: at('13:00'),
        end: at('18:00'),
        publishAt: new Date('2026-10-30T10:00:00+09:00'),
        status: 'published',
      },
    ],
    menus: [
      cut(shop.menuId, await designerNamed(tx, shop.shopId, '지수')),
      cut(minjiMenu.id, minji),
    ],
  });
  return window.id;
}

describeDb('시간대 상세의 빠져 있는 시각 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('같은 묶음 디자이너의 결제 중(paying)과 예약됨·원장님 사정 취소를 읽고, 내 결제는 다른 손님의 결제로 보지 않는다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const me = await createTestCustomer(tx);
      const someone = await createTestCustomer(tx);
      const windowId = await addWindow(tx, shop);
      const jisu = await designerNamed(tx, shop.shopId, '지수');
      const minji = await designerNamed(tx, shop.shopId, '민지');
      const add = async (
        start: string,
        end: string,
        extra: Partial<typeof slots.$inferInsert>,
      ): Promise<string> => {
        const [row] = await tx
          .insert(slots)
          .values(testSlot(shop, start, end, extra))
          .returning({ id: slots.id });
        return row.id;
      };
      const by = (customerId: string, holdExpiresAt = LIVE) => ({
        holdCustomerId: customerId,
        holdExpiresAt,
      });

      const cell = await add('13:00', '14:00', { windowId, ...jisu, ...by(someone.customerId) });
      // 같은 시간의 한 시술 매물도 결제 중이면 그 디자이너의 시각을 막는다(미리 올린 매물은 DB 상태가 scheduled다)
      const single = await add('17:30', '18:30', {
        status: 'scheduled',
        ...minji,
        ...by(someone.customerId),
      });
      const mine = await add('14:00', '15:00', { windowId, ...jisu, ...by(me.customerId) });
      const reserved = await add('15:00', '16:00', { windowId, ...jisu, status: 'reserved' });
      // 결제는 했는데 확인이 늦는 칸은 10분이 끝나도 막는다
      const waiting = await add('16:00', '17:00', {
        windowId,
        ...jisu,
        ...by(someone.customerId, ENDED),
      });
      await tx.insert(orders).values({
        paymentId: `test_${crypto.randomUUID()}`,
        slotId: waiting,
        customerId: someone.customerId,
        salePrice: 14_000,
        amount: 14_000,
        refundPolicyVersion: 'test',
        refundPolicyAgreedAt: NOW,
        status: 'pending',
      });
      const ownerFault = await createTestReservation(
        tx,
        shop,
        someone.customerId,
        '13:00',
        '14:00',
        'cancelled',
        { cancelActor: 'owner_fault', cancelledAt: NOW },
        minji,
      );
      // 이 시간대의 시각을 막지 않는 것: 10분이 끝난 칸, 결제 중이 아닌 매물, 시간대와 겹치지 않는 매물, 다른 디자이너
      await add('17:00', '18:00', { windowId, ...jisu, ...by(someone.customerId, ENDED) });
      await add('14:00', '15:00', minji);
      await add('12:00', '13:00', { ...jisu, ...by(someone.customerId) });
      await add('13:00', '14:00', {
        ...(await designerNamed(tx, shop.shopId, '수아')),
        ...by(someone.customerId),
      });

      const read = async (customerId: string | null) =>
        new Map(
          (await selectBlockingSlots(tx, { windowId, customerId, now: NOW })).map((slot) => [
            slot.slotId,
            slot.paying,
          ]),
        );
      const blocking = [
        [cell, true],
        [single, true],
        [mine, false],
        [reserved, false],
        [waiting, true],
        [ownerFault.slot.id, false],
      ] as const;
      expect(await read(me.customerId)).toEqual(new Map(blocking));
      // 로그인하지 않으면 누구의 결제인지 몰라 모두 다른 손님의 결제다
      expect(await read(null)).toEqual(new Map([...blocking, [mine, true]]));

      // 볼 수 없는 시간대(마감)면 아무것도 알려 주지 않는다
      await tx
        .update(slotWindows)
        .set({ status: 'closed', closeReason: 'other_channel', closedAt: NOW })
        .where(eq(slotWindows.id, windowId));
      expect(await read(null)).toEqual(new Map());
    });
  });

  it('결제 중인 칸은 고를 수 있는 시각에서 빠져 있고, 결제하지 않고 풀리면 막는 매물에서 사라지면서 그 시각이 다시 보인다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const someone = await createTestCustomer(tx);
      const windowId = await addWindow(tx, shop);
      const [cell] = await tx
        .insert(slots)
        .values(
          testSlot(shop, '13:00', '14:00', {
            windowId,
            ...(await designerNamed(tx, shop.shopId, '지수')),
            holdCustomerId: someone.customerId,
            holdExpiresAt: LIVE,
          }),
        )
        .returning({ id: slots.id });
      const query = { windowId, customerId: null, now: NOW };
      const firstStart = async () => {
        const window = await getSlotWindow(tx as unknown as Db, query);
        return window?.menus.find((menu) => menu.menuId === shop.menuId)?.starts[0]?.startAt;
      };

      expect(await firstStart()).toBe(at('14:00').toISOString());
      expect(await selectBlockingSlots(tx, query)).toEqual([{ slotId: cell.id, paying: true }]);

      // 손님이 [취소]하면 칸은 마감(hold_released)으로 닫힌다(WINDOW-04)
      await tx
        .update(slots)
        .set({ status: 'closed', closeReason: 'hold_released', closedAt: NOW })
        .where(eq(slots.id, cell.id));
      expect(await selectBlockingSlots(tx, query)).toEqual([]);
      expect(await firstStart()).toBe(at('13:00').toISOString());
    });
  });
});
