// 매물을 올리거나 고치는 화면을 연 사이 메뉴가 바뀌면 한 번 멈추는지(SLOT-20) 실제 서버 함수로 본다
// (실제 DB, TEST_DATABASE_URL이 있을 때만). 등록·수정·재등록·시간대 등록 네 곳이 모두 저장하지 않고 MENU_CHANGED로 답하는지,
// 지금 값을 다시 보내면 그 값으로 저장되는지 본다. 문구와 비교할 값은 seen-menu.test.ts가 본다.
// 권한 확인과 저장은 진짜를 쓰고, 로그인·요청 시각은 tests/flows/fakes의 가짜를 쓴다

import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, expect, it, vi } from 'vitest';

import { menus, shopActions, slots, slotWindowMenus, slotWindows } from '@/db/schema';

import { createTestShop, testSlot } from '../../../../../tests/db/fixtures';
import {
  closeTestDb,
  describeDb,
  type TestTx,
  withRollback,
} from '../../../../../tests/db/test-db';
import { dataOf, flow, resetFlow, signIn } from '../../../../../tests/flows/fakes';
import { checkSlotDraft, createSlot } from './new/actions';
import { createWindows } from './window/actions';
import { relistSlot, updateSlot } from './actions';
import { seenMenu } from './seen-menu';

vi.mock('@/db', async () => (await import('../../../../../tests/flows/fakes')).fakeDb);
vi.mock(
  '@/lib/request-time',
  async () => (await import('../../../../../tests/flows/fakes')).fakeRequestTime,
);
vi.mock(
  '@/server/supabase/server',
  async () => (await import('../../../../../tests/flows/fakes')).fakeSupabase,
);
vi.mock(
  'next/headers',
  async () => (await import('../../../../../tests/flows/fakes')).fakeNextHeaders,
);
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  ...(await import('../../../../../tests/flows/fakes')).fakeNextServer,
}));
vi.mock('next/cache', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/cache')>()),
  refresh: () => {},
}));
// 재등록은 대시보드로 보내면서 끝난다. 여기서는 옮기지 않는다
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  redirect: () => {},
}));

const kst = (time: string) => new Date(`2026-11-01T${time}:00+09:00`);
const NOW = kst('08:00');
const LENGTH = [{ id: 'length', name: '기장 추가', amount: 10_000 }];
const PRESS_AGAIN = '확인하고 한 번 더 눌러 주세요';

const slotInput = (menuId: string, start: string, discountRate = 30) => ({
  menuId,
  startAt: kst(start).toISOString(),
  discountRate,
  newCustomerOnly: false,
});

const changedWith = (message: string) => ({
  ok: false,
  error: { code: 'MENU_CHANGED', message: `${message} ${PRESS_AGAIN}` },
});

/** 승인된 샵의 원장님으로 들어온다. 메뉴는 커트 20,000원 60분 하나다 */
async function setup(tx: TestTx) {
  flow.db = tx;
  flow.now = NOW;
  const shop = await createTestShop(tx, { status: 'approved' });
  signIn(shop.createdBy, 'owner');
  return shop;
}

/** 화면이 지금 메뉴를 보여 줄 때 서버에 보내는 값 */
async function seenNow(tx: TestTx, menuId: string) {
  const [menu] = await tx.select().from(menus).where(eq(menus.id, menuId));
  return seenMenu(menu);
}

const changeMenu = (tx: TestTx, menuId: string, values: Partial<typeof menus.$inferInsert>) =>
  tx.update(menus).set(values).where(eq(menus.id, menuId));

const slotsOf = (tx: TestTx, shopId: string) =>
  tx.select().from(slots).where(eq(slots.shopId, shopId));

describeDb('매물 화면을 연 사이 메뉴가 바뀌면 한 번 멈춘다 (SLOT-20, 실제 DB)', () => {
  beforeEach(resetFlow);
  afterAll(closeTestDb);

  it('등록: 정가나 옵션이 바뀌었으면 저장하지 않고 알리고, 지금 값을 보내면 그 값으로 올라간다', async () => {
    await withRollback(async (tx) => {
      const { shopId, menuId } = await setup(tx);
      const input = slotInput(menuId, '14:00');
      const seen = await seenNow(tx, menuId);
      await changeMenu(tx, menuId, { listPrice: 22_000, extraOptions: LENGTH });

      // ②의 [다음]은 저장하지 않는 확인이라 그대로 지나간다
      expect(await checkSlotDraft(shopId, input)).toMatchObject({ ok: true });
      expect(await createSlot(shopId, { ...input, seen })).toEqual(
        changedWith('그사이 커트의 정가가 20,000원에서 22,000원으로, 옵션이 바뀌었어요.'),
      );
      expect(await slotsOf(tx, shopId)).toEqual([]);
      expect(await tx.select().from(shopActions).where(eq(shopActions.shopId, shopId))).toEqual([]);

      const again = { ...input, seen: await seenNow(tx, menuId) };
      expect(dataOf(await createSlot(shopId, again)).salePrice).toBe(15_400);
      expect(await slotsOf(tx, shopId)).toEqual([
        expect.objectContaining({ listPrice: 22_000, salePrice: 15_400, extraOptions: LENGTH }),
      ]);
    });
  });

  it('등록: 소요 시간이 늘어 다른 예약과 겹치게 됐으면 메뉴가 바뀌었다고 먼저 알린다', async () => {
    await withRollback(async (tx) => {
      const shop = await setup(tx);
      const { shopId, menuId } = shop;
      await tx.insert(slots).values(testSlot(shop, '15:00', '16:00', { status: 'reserved' }));
      const input = slotInput(menuId, '14:00');
      const seen = await seenNow(tx, menuId);
      await changeMenu(tx, menuId, { durationMinutes: 90 });

      expect(await createSlot(shopId, { ...input, seen })).toEqual(
        changedWith('그사이 커트의 소요 시간이 1시간에서 1시간 30분으로 바뀌었어요.'),
      );
      const again = { ...input, seen: await seenNow(tx, menuId) };
      expect(await createSlot(shopId, again)).toMatchObject({
        ok: false,
        error: { code: 'SLOT_OVERLAP' },
      });
    });
  });

  it('수정: 메뉴가 바뀌었으면 매물을 그대로 두고 알린다. 매물을 다른 사람이 먼저 고쳤으면 그것을 먼저 알린다', async () => {
    await withRollback(async (tx) => {
      const shop = await setup(tx);
      const { shopId, menuId } = shop;
      const [before] = await tx
        .insert(slots)
        .values(testSlot(shop, '14:00', '15:00'))
        .returning();
      const opened = slotInput(menuId, '14:00');
      const input = { ...slotInput(menuId, '14:00', 40), opened };
      const seen = await seenNow(tx, menuId);
      await changeMenu(tx, menuId, { listPrice: 22_000 });

      expect(await updateSlot(shopId, before.id, { ...input, seen })).toEqual(
        changedWith('그사이 커트의 정가가 20,000원에서 22,000원으로 바뀌었어요.'),
      );
      expect(await slotsOf(tx, shopId)).toEqual([before]);

      const again = { ...input, seen: await seenNow(tx, menuId) };
      expect(dataOf(await updateSlot(shopId, before.id, again)).salePrice).toBe(13_200);

      // 지금 할인율은 40%인데 30%일 때 연 화면에서 50%로 저장한다
      expect(
        await updateSlot(shopId, before.id, { ...slotInput(menuId, '14:00', 50), opened, seen }),
      ).toMatchObject({ ok: false, error: { code: 'EDITED_BY_OTHER' } });
      expect(await slotsOf(tx, shopId)).toEqual([
        expect.objectContaining({ listPrice: 22_000, discountRate: 40, salePrice: 13_200 }),
      ]);
    });
  });

  it('재등록: 메뉴가 바뀌었으면 새 매물을 올리지 않고 알리고, 지금 값을 보내면 그 값으로 올라간다', async () => {
    await withRollback(async (tx) => {
      const shop = await setup(tx);
      const { shopId, menuId } = shop;
      const [original] = await tx
        .insert(slots)
        .values(testSlot(shop, '14:00', '15:00', { status: 'cancelled' }))
        .returning();
      const seen = await seenNow(tx, menuId);
      await changeMenu(tx, menuId, { listPrice: 22_000 });

      expect(await relistSlot(shopId, original.id, seen)).toEqual(
        changedWith('그사이 커트의 정가가 20,000원에서 22,000원으로 바뀌었어요.'),
      );
      expect(await slotsOf(tx, shopId)).toEqual([original]);

      await relistSlot(shopId, original.id, await seenNow(tx, menuId));
      const relisted = await tx
        .select()
        .from(slots)
        .where(eq(slots.relistedFromSlotId, original.id));
      expect(relisted).toEqual([
        expect.objectContaining({ status: 'published', listPrice: 22_000, salePrice: 15_400 }),
      ]);
    });
  });

  it('시간대: 고른 서비스 중 하나라도 바뀌었으면 저장하지 않고 바뀐 것만 알린다. 고르지 않은 메뉴는 보지 않는다', async () => {
    await withRollback(async (tx) => {
      const { shopId, menuId } = await setup(tx);
      const addMenu = async (name: string, sortOrder: number) => {
        const [menu] = await tx
          .insert(menus)
          .values({
            shopId,
            serviceType: 'perm',
            name,
            listPrice: 90_000,
            durationMinutes: 120,
            sortOrder,
          })
          .returning();
        return menu.id;
      };
      const permId = await addMenu('펌', 1);
      const unusedId = await addMenu('안 고른 펌', 2);
      const input = {
        ranges: [{ startAt: kst('13:00').toISOString(), endAt: kst('18:00').toISOString() }],
        menus: [
          { menuId, discountRate: 30 },
          { menuId: permId, discountRate: 20 },
        ],
        newCustomerOnly: false,
      };
      const seen = [await seenNow(tx, menuId), await seenNow(tx, permId)];
      const windowsOf = () => tx.select().from(slotWindows).where(eq(slotWindows.shopId, shopId));

      await changeMenu(tx, unusedId, { listPrice: 50_000 });
      await changeMenu(tx, permId, { listPrice: 95_000 });
      expect(await createWindows(shopId, input, seen)).toEqual(
        changedWith('그사이 펌의 정가가 90,000원에서 95,000원으로 바뀌었어요.'),
      );
      // 본 값을 빠뜨린 서비스가 있으면 비교할 수 없어서 멈춘다
      expect(await createWindows(shopId, input, [seen[0]])).toEqual(
        changedWith('그사이 메뉴가 바뀌었어요.'),
      );
      expect(await windowsOf()).toEqual([]);

      const again = [seen[0], await seenNow(tx, permId)];
      const { windows } = dataOf(await createWindows(shopId, input, again));
      expect(await windowsOf()).toHaveLength(1);
      const saved = await tx
        .select({ menuId: slotWindowMenus.menuId, salePrice: slotWindowMenus.salePrice })
        .from(slotWindowMenus)
        .where(eq(slotWindowMenus.windowId, windows[0].windowId));
      expect(new Map(saved.map((row) => [row.menuId, row.salePrice]))).toEqual(
        new Map([
          [menuId, 14_000],
          [permId, 76_000],
        ]),
      );
    });
  });

  it('시간대: 화면을 연 사이 숨긴 서비스는 바뀌었다는 안내가 아니라 다시 고르라는 안내로 막힌다', async () => {
    await withRollback(async (tx) => {
      const { shopId, menuId } = await setup(tx);
      const seen = [await seenNow(tx, menuId)];
      await changeMenu(tx, menuId, { listPrice: 22_000, hiddenAt: NOW });
      const input = {
        ranges: [{ startAt: kst('13:00').toISOString(), endAt: kst('18:00').toISOString() }],
        menus: [{ menuId, discountRate: 30 }],
        newCustomerOnly: false,
      };
      expect(await createWindows(shopId, input, seen)).toMatchObject({
        ok: false,
        error: { code: 'MENU_NOT_FOUND' },
      });
    });
  });
});
