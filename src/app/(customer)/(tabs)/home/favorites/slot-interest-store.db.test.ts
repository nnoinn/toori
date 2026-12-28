// 관심 매물(C-211) 저장·조회를 실제 DB로 본다. TEST_DATABASE_URL이 있을 때만 돈다(PR 자동 검사).
// 표 slot_interests는 #623(마이그레이션 0024)이 만든다

import { eq, inArray } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { shops, slotInterests, slots, slotWindowMenus, slotWindows } from '@/db/schema';
import type { ListItem } from '@/features/map/slot-list/types';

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
import {
  addSlotInterest,
  addWindowInterest,
  isSlotInterested,
  isWindowInterested,
  removeSlotInterest,
  removeWindowInterest,
  selectInterestedItems,
  selectInterestIds,
  selectInterestItems,
} from './slot-interest-store';

afterAll(closeTestDb);

/** 매물(11/1)은 모두 게시 시각(10/30) 뒤, 시작 전 */
const NOW = new Date('2026-10-31T09:00:00+09:00');

/** 목록 한 줄의 id(매물이면 매물 id, 시간대면 시간대 id) */
const idOf = (item: ListItem) => (item.kind === 'slot' ? item.slotId : item.windowId);

/** 시간대 매물 하나(11/1 14:00~18:00, 게시중)와 그 서비스(샵의 커트 메뉴, 60분 30%) */
async function insertWindow(
  tx: TestTx,
  shop: TestShop,
  extra: Partial<typeof slotWindows.$inferInsert> = {},
) {
  const [window] = await tx
    .insert(slotWindows)
    .values({
      shopId: shop.shopId,
      startAt: new Date('2026-11-01T14:00:00+09:00'),
      endAt: new Date('2026-11-01T18:00:00+09:00'),
      publishAt: new Date('2026-10-30T14:00:00+09:00'),
      status: 'published',
      createdBy: shop.createdBy,
      ...extra,
    })
    .returning();
  await tx.insert(slotWindowMenus).values({
    windowId: window.id,
    menuId: shop.menuId,
    serviceType: 'cut',
    menuName: '커트',
    listPrice: 20000,
    durationMinutes: 60,
    discountRate: 30,
    salePrice: 14000,
  });
  return window;
}

async function insertSlot(
  tx: TestTx,
  shop: TestShop,
  start: string,
  end: string,
  extra: Partial<typeof slots.$inferInsert> = {},
) {
  const [row] = await tx
    .insert(slots)
    .values(testSlot(shop, start, end, extra))
    .returning();
  return row;
}

describeDb('관심 매물 (C-211)', () => {
  it('켜고 끄기: 내 관심만 바뀌고, 여러 번 눌러도 하나다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const me = await createTestCustomer(tx);
      const other = await createTestCustomer(tx);
      const slot = await insertSlot(tx, shop, '10:00', '11:00');

      expect(await addSlotInterest(tx, me.customerId, slot.id)).toBe(true);
      expect(await addSlotInterest(tx, me.customerId, slot.id)).toBe(true);
      expect(await isSlotInterested(tx, me.customerId, slot.id)).toBe(true);
      expect(await isSlotInterested(tx, other.customerId, slot.id)).toBe(false);
      expect(await tx.select().from(slotInterests)).toHaveLength(1);

      await removeSlotInterest(tx, other.customerId, slot.id);
      expect(await isSlotInterested(tx, me.customerId, slot.id)).toBe(true);
      await removeSlotInterest(tx, me.customerId, slot.id);
      expect(await isSlotInterested(tx, me.customerId, slot.id)).toBe(false);
    });
  });

  it('카드 하트용 id 모음: 내 관심만 매물·시간대로 나눠서(다른 고객 것은 빼고)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const me = await createTestCustomer(tx);
      const other = await createTestCustomer(tx);
      const first = await insertSlot(tx, shop, '10:00', '11:00');
      const second = await insertSlot(tx, shop, '12:00', '13:00');
      const theirs = await insertSlot(tx, shop, '19:00', '20:00');
      const window = await insertWindow(tx, shop);

      expect(await selectInterestIds(tx, me.customerId)).toEqual({ slotIds: [], windowIds: [] });
      await addSlotInterest(tx, me.customerId, first.id);
      await addSlotInterest(tx, me.customerId, second.id);
      await addWindowInterest(tx, me.customerId, window.id);
      await addSlotInterest(tx, other.customerId, theirs.id);

      const mine = await selectInterestIds(tx, me.customerId);
      expect(mine.slotIds.sort()).toEqual([first.id, second.id].sort());
      expect(mine.windowIds).toEqual([window.id]);
      expect(await selectInterestIds(tx, other.customerId)).toEqual({
        slotIds: [theirs.id],
        windowIds: [],
      });
    });
  });

  it('시간대 켜고 끄기: 내 관심만 바뀌고, 관심 표시할 수 없는 시간대(승인 안 된 샵·게시 전·없는 시간대)는 저장하지 않는다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const pending = await createTestShop(tx, { status: 'pending' });
      const me = await createTestCustomer(tx);
      const other = await createTestCustomer(tx);
      const window = await insertWindow(tx, shop);
      const unapproved = await insertWindow(tx, pending);
      const scheduled = await insertWindow(tx, shop, {
        startAt: new Date('2026-11-02T14:00:00+09:00'),
        endAt: new Date('2026-11-02T18:00:00+09:00'),
        status: 'scheduled',
        publishAt: new Date('2099-01-01T00:00:00+09:00'),
      });

      expect(await addWindowInterest(tx, me.customerId, window.id)).toBe(true);
      expect(await addWindowInterest(tx, me.customerId, window.id)).toBe(true);
      expect(await isWindowInterested(tx, me.customerId, window.id)).toBe(true);
      expect(await isWindowInterested(tx, other.customerId, window.id)).toBe(false);
      for (const windowId of [
        unapproved.id,
        scheduled.id,
        '00000000-0000-4000-8000-000000000000',
      ]) {
        expect(await addWindowInterest(tx, me.customerId, windowId)).toBe(false);
      }
      expect(await tx.select().from(slotInterests)).toHaveLength(1);

      await removeWindowInterest(tx, other.customerId, window.id);
      expect(await isWindowInterested(tx, me.customerId, window.id)).toBe(true);
      await removeWindowInterest(tx, me.customerId, window.id);
      expect(await isWindowInterested(tx, me.customerId, window.id)).toBe(false);
    });
  });

  it('관심 표시할 수 없는 매물: 승인 안 된 샵, 게시 전, 시간대 안에서 손님이 만든 매물, 없는 매물', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const pending = await createTestShop(tx, { status: 'pending' });
      const me = await createTestCustomer(tx);
      const unapproved = await insertSlot(tx, pending, '10:00', '11:00');
      const scheduled = await insertSlot(tx, shop, '12:00', '13:00', {
        status: 'scheduled',
        publishAt: new Date('2099-01-01T00:00:00+09:00'),
      });
      const [window] = await tx
        .insert(slotWindows)
        .values({
          shopId: shop.shopId,
          startAt: new Date('2026-11-01T14:00:00+09:00'),
          endAt: new Date('2026-11-01T18:00:00+09:00'),
          publishAt: new Date('2026-10-30T14:00:00+09:00'),
          status: 'published',
          createdBy: shop.createdBy,
        })
        .returning();
      const inWindow = await insertSlot(tx, shop, '15:00', '16:00', { windowId: window.id });

      for (const slotId of [
        unapproved.id,
        scheduled.id,
        inWindow.id,
        '00000000-0000-4000-8000-000000000000',
      ]) {
        expect(await addSlotInterest(tx, me.customerId, slotId)).toBe(false);
      }
      expect(await tx.select().from(slotInterests)).toEqual([]);
    });
  });

  it('목록: 최근 표시한 순, 마감된 매물은 아래 칸, 볼 수 없게 된 매물은 뺀다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const me = await createTestCustomer(tx);
      const first = await insertSlot(tx, shop, '10:00', '11:00');
      const second = await insertSlot(tx, shop, '12:00', '13:00', {
        discountRate: 50,
        salePrice: 10000,
      });
      const closed = await insertSlot(tx, shop, '14:00', '15:00');
      const onlyNew = await insertSlot(tx, shop, '16:00', '17:00', { newCustomerOnly: true });
      for (const slot of [first, second, closed, onlyNew]) {
        expect(await addSlotInterest(tx, me.customerId, slot.id)).toBe(true);
      }
      // 표시한 뒤 원장님이 마감하고, 이 고객이 그 샵을 이용해서 신규 고객 전용이 보이지 않게 됐다
      await tx.update(slots).set({ status: 'closed' }).where(eq(slots.id, closed.id));
      await createTestReservation(tx, shop, me.customerId, '08:00', '09:00', 'completed');
      // 표시한 순서를 분명히 한다
      for (const [i, slot] of [first, second, closed, onlyNew].entries()) {
        await tx
          .update(slotInterests)
          .set({ createdAt: new Date(`2026-10-30T1${i}:00:00+09:00`) })
          .where(eq(slotInterests.slotId, slot.id));
      }

      const result = await selectInterestedItems(tx, { customerId: me.customerId, now: NOW });
      expect(result.open.map(idOf)).toEqual([second.id, first.id]);
      expect(result.open[0]).toMatchObject({ kind: 'slot', discountRate: 50, salePrice: 10000 });
      expect(result.closed.map(idOf)).toEqual([closed.id]);

      // 시작이 지나면 마감된 매물 칸으로
      const later = await selectInterestedItems(tx, {
        customerId: me.customerId,
        now: new Date('2026-11-01T11:30:00+09:00'),
      });
      expect(later.open.map(idOf)).toEqual([second.id]);
      expect(later.closed.map(idOf)).toEqual([closed.id, first.id]);

      // 모두 시작이 지난 뒤에도 볼 수 없게 된 매물은 빠지고, 샵이 승인된 샵이 아니게 되면 모두 빠진다
      const after = { customerId: me.customerId, now: new Date('2026-11-01T18:00:00+09:00') };
      const passed = await selectInterestedItems(tx, after);
      expect(passed.open).toEqual([]);
      expect(passed.closedKeys).toEqual([closed, second, first].map(({ id }) => `slot:${id}`));
      expect(passed.closed.map(idOf)).toEqual([closed.id, second.id, first.id]);
      await tx.update(shops).set({ status: 'pending' }).where(eq(shops.id, shop.shopId));
      expect(await selectInterestedItems(tx, after)).toEqual({
        open: [],
        closedKeys: [],
        closed: [],
      });
    });
  });

  it('마감된 관심 매물은 50개를 넘어도 모두 볼 수 있다: 순서는 전부, 내용은 앞 20개, 나머지는 열쇠로 물어 받는다(#1012 손-4)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const me = await createTestCustomer(tx);
      const other = await createTestCustomer(tx);
      const now = new Date('2026-11-01T11:30:00+09:00');
      // 시작이 지난 매물과, 시작 전에 원장님이 마감한 매물이 번갈아 있다
      const rows = await tx
        .insert(slots)
        .values(
          Array.from({ length: 55 }, (_, index) =>
            index % 2 === 0
              ? testSlot(shop, '10:00', '11:00', { status: 'closed' })
              : testSlot(shop, '14:00', '15:00', { status: 'closed' }),
          ),
        )
        .returning({ id: slots.id });
      const bookable = await insertSlot(tx, shop, '16:00', '17:00');
      const marked = [...rows, bookable];
      await tx.insert(slotInterests).values(
        marked.map(({ id }, index) => ({
          customerId: me.customerId,
          slotId: id,
          createdAt: new Date(Date.parse('2026-10-30T10:00:00+09:00') + index * 60_000),
        })),
      );

      const query = { customerId: me.customerId, now };
      const recentFirst = rows.map(({ id }) => id).reverse();
      const result = await selectInterestedItems(tx, query);
      expect(result.open.map(idOf)).toEqual([bookable.id]);
      expect(result.closedKeys).toEqual(recentFirst.map((id) => `slot:${id}`));
      expect(result.closed.map(idOf)).toEqual(recentFirst.slice(0, 20));

      const rest = { slotIds: recentFirst.slice(20, 40), windowIds: [] };
      const next = await selectInterestItems(tx, query, rest);
      expect(next.map(idOf).sort()).toEqual([...rest.slotIds].sort());
      // 내가 관심 표시하지 않은 매물은 물어도 주지 않는다(X-102)
      const theirs = { customerId: other.customerId, now };
      expect(await selectInterestItems(tx, theirs, rest)).toEqual([]);
      expect(await selectInterestedItems(tx, theirs)).toEqual({
        open: [],
        closedKeys: [],
        closed: [],
      });
    });
  });

  it('목록의 매물 카드에도 매물에 옮겨 적은 디자이너 이름(S-110), 비어 있으면 null', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const me = await createTestCustomer(tx);
      const named = await insertSlot(
        tx,
        shop,
        '10:00',
        '11:00',
        await designerNamed(tx, shop.shopId, '지수'),
      );
      const unnamed = await insertSlot(tx, shop, '12:00', '13:00');
      for (const slot of [named, unnamed]) {
        expect(await addSlotInterest(tx, me.customerId, slot.id)).toBe(true);
      }

      const { open } = await selectInterestedItems(tx, { customerId: me.customerId, now: NOW });
      const designerOf = (slotId: string) =>
        open.find((item) => item.kind === 'slot' && item.slotId === slotId);
      expect(open).toHaveLength(2);
      expect(designerOf(named.id)).toMatchObject({ designerName: '지수' });
      expect(designerOf(unnamed.id)).toMatchObject({ designerName: null });
    });
  });

  it('목록의 시간대 카드에도 센 서비스의 디자이너 이름(S-110): 지금 시작할 수 있는 서비스로, 마감된 시간대는 모든 서비스로', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const me = await createTestCustomer(tx);
      const open = await insertWindow(tx, shop);
      const closedWindow = await insertWindow(tx, shop, {
        startAt: new Date('2026-11-01T19:00:00+09:00'),
        endAt: new Date('2026-11-01T21:00:00+09:00'),
      });
      const named = await insertWindow(tx, shop, {
        startAt: new Date('2026-11-01T21:00:00+09:00'),
        endAt: new Date('2026-11-01T23:00:00+09:00'),
      });
      // 열린 시간대와 마감할 시간대의 서비스는 디자이너 지수, 나머지 하나는 이름 없음
      await tx
        .update(slotWindowMenus)
        .set(await designerNamed(tx, shop.shopId, '지수'))
        .where(inArray(slotWindowMenus.windowId, [open.id, closedWindow.id]));
      for (const window of [open, closedWindow, named]) {
        expect(await addWindowInterest(tx, me.customerId, window.id)).toBe(true);
      }
      // 관심 표시한 뒤 원장님이 시간대 하나를 마감했다
      await tx
        .update(slotWindows)
        .set({ status: 'closed', closedAt: NOW })
        .where(eq(slotWindows.id, closedWindow.id));

      const result = await selectInterestedItems(tx, { customerId: me.customerId, now: NOW });
      const designersOf = (items: ListItem[], windowId: string) => {
        const item = items.find((row) => row.kind === 'window' && row.windowId === windowId);
        return item?.kind === 'window' ? item.designerNames : undefined;
      };
      expect(designersOf(result.open, open.id)).toEqual(['지수']);
      expect(designersOf(result.open, named.id)).toEqual([]);
      expect(designersOf(result.closed, closedWindow.id)).toEqual(['지수']);
    });
  });

  it('목록의 시간대: 매물과 섞여 최근 순, 지금 시작할 수 있으면 위 칸, 마감·끝나면 아래 칸, 볼 수 없는 시간대는 뺀다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const me = await createTestCustomer(tx);
      const slot = await insertSlot(tx, shop, '10:00', '11:00');
      const open = await insertWindow(tx, shop);
      const closedWindow = await insertWindow(tx, shop, {
        startAt: new Date('2026-11-01T19:00:00+09:00'),
        endAt: new Date('2026-11-01T21:00:00+09:00'),
      });
      const onlyNew = await insertWindow(tx, shop, {
        startAt: new Date('2026-11-01T21:00:00+09:00'),
        endAt: new Date('2026-11-01T23:00:00+09:00'),
        newCustomerOnly: true,
      });
      expect(await addSlotInterest(tx, me.customerId, slot.id)).toBe(true);
      for (const window of [open, closedWindow, onlyNew]) {
        expect(await addWindowInterest(tx, me.customerId, window.id)).toBe(true);
      }
      // 표시한 순서: 매물 → 시간대 → 마감될 시간대 → 신규 고객 전용 시간대
      const order: [kind: 'slot' | 'window', id: string][] = [
        ['slot', slot.id],
        ['window', open.id],
        ['window', closedWindow.id],
        ['window', onlyNew.id],
      ];
      for (const [i, [kind, id]] of order.entries()) {
        await tx
          .update(slotInterests)
          .set({ createdAt: new Date(`2026-10-30T1${i}:00:00+09:00`) })
          .where(kind === 'slot' ? eq(slotInterests.slotId, id) : eq(slotInterests.windowId, id));
      }
      // 원장님이 시간대 하나를 마감하고, 이 고객이 그 샵을 이용해서 신규 고객 전용 시간대가 보이지 않게 됐다
      await tx
        .update(slotWindows)
        .set({ status: 'closed', closedAt: NOW })
        .where(eq(slotWindows.id, closedWindow.id));
      await createTestReservation(tx, shop, me.customerId, '08:00', '09:00', 'completed');

      const result = await selectInterestedItems(tx, { customerId: me.customerId, now: NOW });
      expect(result.open.map(idOf)).toEqual([open.id, slot.id]);
      expect(result.open[0]).toMatchObject({
        kind: 'window',
        firstMenuName: '커트',
        menuCount: 1,
        maxDiscountRate: 30,
        minSalePrice: 14000,
      });
      expect(result.closed.map(idOf)).toEqual([closedWindow.id]);
      expect(result.closed[0]).toMatchObject({ kind: 'window', firstMenuName: '커트' });

      // 시간대가 끝나면 마감된 매물 칸으로
      const later = await selectInterestedItems(tx, {
        customerId: me.customerId,
        now: new Date('2026-11-01T18:30:00+09:00'),
      });
      expect(later.open.map(idOf)).toEqual([]);
      expect(later.closed.map(idOf)).toEqual([closedWindow.id, open.id, slot.id]);

      // 모두 끝난 뒤에도 볼 수 없는 시간대는 빠진다. 시간대도 열쇠로 물어 받는다
      const query = { customerId: me.customerId, now: new Date('2026-11-02T00:00:00+09:00') };
      const passed = await selectInterestedItems(tx, query);
      expect(passed.closedKeys).toEqual([
        `window:${closedWindow.id}`,
        `window:${open.id}`,
        `slot:${slot.id}`,
      ]);
      expect(passed.closed.map(idOf)).toEqual([closedWindow.id, open.id, slot.id]);
      const asked = { slotIds: [slot.id], windowIds: [open.id, onlyNew.id] };
      const items = await selectInterestItems(tx, query, asked);
      expect(items.map(idOf).sort()).toEqual([slot.id, open.id].sort());
    });
  });
});
