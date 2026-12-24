// 정가 부풀리기 의심(A-113) 조회를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// 7일·30일 경계, 내리거나 되돌린 정가, 시간대 매물, 올린 뒤 고친 매물, 여러 번 올린 정가, 메뉴마다 한 줄, 승인된 샵만, [확인함] 뒤를 본다.
// 테스트 DB에는 다른 메뉴도 있어서 이 테스트가 만든 메뉴만 골라 본다.
// 기댓값의 근거: docs/stage3-spec.md A-113(정가를 올린 지 7일 안에 그 메뉴로 매물을 올렸으면 의심, 표시만 하고 막지 않는다),
// 12/22 강규민 승인 계획(되돌린 정가 빼기, 시간대 매물 포함, 최근 30일, 확인함 뒤 또 올리면 다시 나오기)

import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import {
  adminActions,
  adminProfiles,
  menuPriceChanges,
  menus,
  shops,
  slots,
  slotWindowMenus,
  slotWindows,
} from '@/db/schema';

import {
  createTestShop,
  createTestUser,
  type TestShop,
  testSlot,
} from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../tests/db/test-db';
import { selectPriceRaises } from './price-raises-store';

const NOW = new Date('2026-12-22T05:00:00Z');
const SECOND = 1000;
const HOUR = 60 * 60 * SECOND;
const daysAgo = (days: number, extraMs = 0) => new Date(NOW.getTime() - days * 24 * HOUR + extraMs);
const LIMIT = 10_000;
const STARTS = ['09:00', '10:00', '11:00', '12:00', '13:00'];

const approvedShop = (tx: TestTx, name: string) => createTestShop(tx, { name, status: 'approved' });

async function change(tx: TestTx, menuId: string, from: number, to: number, createdAt: Date) {
  await tx
    .insert(menuPriceChanges)
    .values({ menuId, previousListPrice: from, listPrice: to, createdAt });
}

/** 매물 하나. 고친 적이 없으면 updatedAt은 올린 때와 같다. 같은 메뉴로 여러 개면 nth로 시작 시각을 다르게 준다 */
async function addSlot(
  tx: TestTx,
  shop: TestShop,
  listPrice: number,
  createdAt: Date,
  options: { updatedAt?: Date; nth?: number; windowId?: string } = {},
) {
  const { updatedAt = createdAt, nth = 0, windowId } = options;
  await tx.insert(slots).values(
    testSlot(shop, STARTS[nth], STARTS[nth + 1], {
      listPrice,
      salePrice: Math.floor(listPrice * 0.7),
      createdAt,
      updatedAt,
      windowId,
    }),
  );
}

/** 시간대 매물을 그 메뉴 서비스 하나로 올린다 */
async function addWindow(tx: TestTx, shop: TestShop, listPrice: number, createdAt: Date) {
  const [window] = await tx
    .insert(slotWindows)
    .values({
      shopId: shop.shopId,
      startAt: new Date('2026-11-01T14:00:00+09:00'),
      endAt: new Date('2026-11-01T17:00:00+09:00'),
      publishAt: new Date('2026-10-30T10:00:00+09:00'),
      status: 'published',
      createdBy: shop.createdBy,
      createdAt,
    })
    .returning({ id: slotWindows.id });
  await tx.insert(slotWindowMenus).values({
    windowId: window.id,
    menuId: shop.menuId,
    serviceType: 'cut',
    menuName: '커트',
    listPrice,
    durationMinutes: 60,
    discountRate: 20,
    salePrice: Math.floor(listPrice * 0.8),
    createdAt,
  });
  return window.id;
}

/** 그 메뉴의 의심 한 줄. 없으면 undefined */
async function raiseOf(tx: TestTx, shop: TestShop) {
  const { rows } = await selectPriceRaises(tx, NOW, { limit: LIMIT, menuId: shop.menuId });
  expect(rows.length).toBeLessThanOrEqual(1);
  return rows[0];
}

describeDb('정가 부풀리기 의심 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('정가를 올린 지 7일 안에 올린 매물만 의심이고, 딱 7일까지는 의심이다', async () => {
    await withRollback(async (tx) => {
      const soon = await approvedShop(tx, '바로 올린 샵');
      await change(tx, soon.menuId, 30000, 40000, daysAgo(3));
      await addSlot(tx, soon, 40000, daysAgo(2));
      const [menu] = await tx
        .select({ name: menus.name })
        .from(menus)
        .where(eq(menus.id, soon.menuId));
      const naverPlaceUrl = 'https://naver.me/test1234';
      await tx.update(shops).set({ naverPlaceUrl }).where(eq(shops.id, soon.shopId));
      expect(await raiseOf(tx, soon)).toEqual({
        menuId: soon.menuId,
        menuName: menu.name,
        shopId: soon.shopId,
        shopName: '바로 올린 샵',
        naverPlaceUrl,
        previousListPrice: 30000,
        raisedAt: daysAgo(3),
        listPrice: 40000,
        discountRate: 30,
        salePrice: 28000,
        at: daysAgo(2),
        edited: false,
        listingCount: 1,
        lastCheck: null,
        needsCheck: true,
      });

      const edge = await approvedShop(tx, '딱 7일 샵');
      await change(tx, edge.menuId, 30000, 40000, daysAgo(10));
      await addSlot(tx, edge, 40000, daysAgo(3));
      expect((await raiseOf(tx, edge))?.at).toEqual(daysAgo(3));

      const late = await approvedShop(tx, '7일 넘긴 샵');
      await change(tx, late.menuId, 30000, 40000, daysAgo(10));
      await addSlot(tx, late, 40000, daysAgo(3, SECOND));
      expect(await raiseOf(tx, late)).toBeUndefined();
    });
  });

  it('정가를 내렸거나, 올렸다가 되돌린 뒤 올렸거나, 올리기 전에 올린 매물은 의심이 아니다', async () => {
    await withRollback(async (tx) => {
      const lowered = await approvedShop(tx, '내린 샵');
      await change(tx, lowered.menuId, 40000, 30000, daysAgo(3));
      await addSlot(tx, lowered, 30000, daysAgo(2));
      expect(await raiseOf(tx, lowered)).toBeUndefined();

      const restored = await approvedShop(tx, '되돌린 샵');
      await change(tx, restored.menuId, 30000, 40000, daysAgo(3));
      await change(tx, restored.menuId, 40000, 30000, daysAgo(3, HOUR));
      await addSlot(tx, restored, 30000, daysAgo(2));
      expect(await raiseOf(tx, restored)).toBeUndefined();

      const before = await approvedShop(tx, '먼저 올린 샵');
      await addSlot(tx, before, 30000, daysAgo(4));
      await change(tx, before.menuId, 30000, 40000, daysAgo(3));
      expect(await raiseOf(tx, before)).toBeUndefined();
    });
  });

  it('시간대 매물의 서비스도 보고, 예약되며 생긴 시간대의 칸은 매물로 세지 않는다', async () => {
    await withRollback(async (tx) => {
      const shop = await approvedShop(tx, '시간대 샵');
      await change(tx, shop.menuId, 30000, 40000, daysAgo(3));
      const windowId = await addWindow(tx, shop, 40000, daysAgo(2));
      await addSlot(tx, shop, 40000, daysAgo(1), { windowId });
      expect(await raiseOf(tx, shop)).toMatchObject({
        at: daysAgo(2),
        discountRate: 20,
        salePrice: 32000,
        edited: false,
        listingCount: 1,
      });

      const twice = await approvedShop(tx, '두 번 올린 시간대 샵');
      await change(tx, twice.menuId, 20000, 30000, daysAgo(5));
      await change(tx, twice.menuId, 30000, 40000, daysAgo(3));
      await addWindow(tx, twice, 40000, daysAgo(2));
      expect(await raiseOf(tx, twice)).toMatchObject({
        previousListPrice: 20000,
        raisedAt: daysAgo(3),
      });

      const late = await approvedShop(tx, '7일 넘긴 시간대 샵');
      await change(tx, late.menuId, 30000, 40000, daysAgo(10));
      await addWindow(tx, late, 40000, daysAgo(3, SECOND));
      expect(await raiseOf(tx, late)).toBeUndefined();

      const lowered = await approvedShop(tx, '되돌린 시간대 샵');
      await change(tx, lowered.menuId, 30000, 40000, daysAgo(3));
      await addWindow(tx, lowered, 30000, daysAgo(2));
      expect(await raiseOf(tx, lowered)).toBeUndefined();
    });
  });

  it('정가를 올리기 전에 올린 매물을 올린 뒤 7일 안에 고쳐 새 정가가 되면 의심이고, 정가를 올린 때로 센다', async () => {
    await withRollback(async (tx) => {
      const edited = await approvedShop(tx, '고친 샵');
      await change(tx, edited.menuId, 30000, 40000, daysAgo(3));
      await addSlot(tx, edited, 40000, daysAgo(4), { updatedAt: daysAgo(2) });
      expect(await raiseOf(tx, edited)).toMatchObject({
        previousListPrice: 30000,
        listPrice: 40000,
        at: daysAgo(3),
        edited: true,
      });

      const editedLate = await approvedShop(tx, '늦게 고친 샵');
      await change(tx, editedLate.menuId, 30000, 40000, daysAgo(10));
      await addSlot(tx, editedLate, 40000, daysAgo(11), { updatedAt: daysAgo(3, SECOND) });
      expect(await raiseOf(tx, editedLate)).toBeUndefined();

      // 40,000원일 때 올린 매물. 정가를 내렸다가 다시 올린 뒤 예약 등으로 줄이 바뀌어도 고친 것이 아니다
      const sameAsPosted = await approvedShop(tx, '고치지 않은 샵');
      await addSlot(tx, sameAsPosted, 40000, daysAgo(5), { updatedAt: daysAgo(1) });
      await change(tx, sameAsPosted.menuId, 40000, 30000, daysAgo(4));
      await change(tx, sameAsPosted.menuId, 30000, 40000, daysAgo(3));
      expect(await raiseOf(tx, sameAsPosted)).toBeUndefined();
    });
  });

  it('메뉴마다 한 줄로 가장 늦게 올린 매물과 의심 매물 수를 주고, 여러 번 올렸으면 가장 낮은 예전 정가와 견준다', async () => {
    await withRollback(async (tx) => {
      const shop = await approvedShop(tx, '여러 번 올린 샵');
      await change(tx, shop.menuId, 20000, 30000, daysAgo(6));
      await change(tx, shop.menuId, 30000, 40000, daysAgo(4));
      await addSlot(tx, shop, 30000, daysAgo(5), { nth: 0 });
      await addSlot(tx, shop, 40000, daysAgo(2), { nth: 2 });
      await addWindow(tx, shop, 40000, daysAgo(3));
      expect(await raiseOf(tx, shop)).toMatchObject({
        previousListPrice: 20000,
        listPrice: 40000,
        raisedAt: daysAgo(4),
        at: daysAgo(2),
        discountRate: 30,
        listingCount: 3,
      });
    });
  });

  it('최근 30일 안에 올린 매물만, 승인된 샵만 본다', async () => {
    await withRollback(async (tx) => {
      const edge = await approvedShop(tx, '딱 30일 샵');
      await change(tx, edge.menuId, 30000, 40000, daysAgo(37));
      await addSlot(tx, edge, 40000, daysAgo(30));
      expect((await raiseOf(tx, edge))?.at).toEqual(daysAgo(30));

      const old = await approvedShop(tx, '30일 넘긴 샵');
      await change(tx, old.menuId, 30000, 40000, daysAgo(31));
      await addSlot(tx, old, 40000, daysAgo(30, -SECOND));
      expect(await raiseOf(tx, old)).toBeUndefined();

      const withdrawn = await createTestShop(tx, { name: '탈퇴한 샵', status: 'withdrawn' });
      await change(tx, withdrawn.menuId, 30000, 40000, daysAgo(3));
      await addSlot(tx, withdrawn, 40000, daysAgo(2));
      expect(await raiseOf(tx, withdrawn)).toBeUndefined();
    });
  });

  it('[확인함]을 남기면 첫 화면 카드에서 빠지고, 그 뒤 의심 매물을 또 올리면 다시 나온다', async () => {
    await withRollback(async (tx) => {
      const adminId = await createTestUser(tx);
      await tx.insert(adminProfiles).values({ userId: adminId, name: '가 운영자' });
      const shop = await approvedShop(tx, '확인한 샵');
      await change(tx, shop.menuId, 30000, 40000, daysAgo(5));
      await addSlot(tx, shop, 40000, daysAgo(4), { nth: 0 });
      const check = { action: 'menu.price_raise_check', targetType: 'menu', targetId: shop.menuId };
      await tx.insert(adminActions).values([
        { ...check, adminId, memo: '예전 확인', createdAt: daysAgo(3, -HOUR) },
        { ...check, adminId, memo: '재료값이 오름', createdAt: daysAgo(3) },
        // 다른 일로 남긴 기록은 확인이 아니다
        { ...check, adminId, action: 'menu.other', createdAt: daysAgo(0) },
      ]);
      const card = { limit: LIMIT, menuId: shop.menuId, uncheckedOnly: true };
      const lastCheck = { at: daysAgo(3), adminName: '가 운영자', memo: '재료값이 오름' };

      expect(await selectPriceRaises(tx, NOW, card)).toEqual({ total: 0, unchecked: 0, rows: [] });
      const list = await selectPriceRaises(tx, NOW, { limit: LIMIT, menuId: shop.menuId });
      expect([list.total, list.unchecked]).toEqual([1, 0]);
      expect(list.rows[0]).toMatchObject({ needsCheck: false, lastCheck });

      await addSlot(tx, shop, 40000, daysAgo(2), { nth: 2 });
      const again = await selectPriceRaises(tx, NOW, card);
      expect([again.total, again.unchecked]).toEqual([1, 1]);
      expect(again.rows[0]).toMatchObject({ needsCheck: true, at: daysAgo(2), lastCheck });
    });
  });

  it('확인하지 않은 것부터, 그 안에서는 늦게 올린 순으로 주고, limit을 넘어도 전체 수를 센다', async () => {
    await withRollback(async (tx) => {
      const adminId = await createTestUser(tx);
      const names = ['먼저 올린 샵', '늦게 올린 샵', '확인한 샵'];
      const made: TestShop[] = [];
      for (const [index, name] of names.entries()) {
        const shop = await approvedShop(tx, name);
        await change(tx, shop.menuId, 30000, 40000, daysAgo(5));
        await addSlot(tx, shop, 40000, daysAgo(4 - index));
        made.push(shop);
      }
      await tx.insert(adminActions).values({
        adminId,
        action: 'menu.price_raise_check',
        targetType: 'menu',
        targetId: made[2].menuId,
        createdAt: daysAgo(1),
      });

      const all = await selectPriceRaises(tx, NOW, { limit: LIMIT });
      const mine = all.rows.filter((row) => made.some((shop) => shop.menuId === row.menuId));
      expect(mine.map((row) => row.shopName)).toEqual([
        '늦게 올린 샵',
        '먼저 올린 샵',
        '확인한 샵',
      ]);

      const one = await selectPriceRaises(tx, NOW, { limit: 1 });
      expect(one.rows).toHaveLength(1);
      expect([one.total, one.unchecked]).toEqual([all.total, all.unchecked]);
      expect(all.total).toBe(all.rows.length);
      expect(all.unchecked).toBe(all.rows.filter((row) => row.needsCheck).length);
    });
  });
});
