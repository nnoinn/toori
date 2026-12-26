// 디자이너 프로필 창의 '지금 올라온 매물'과 샵 프로필 '지금 매물' 디자이너 거르기(C-312)를 실제 DB로 본다
// (DESIGNER-09·DESIGNER-14). 목록과 같은 조회라 신규 고객 전용 판별(C-306)도 같다.
// TEST_DATABASE_URL이 있을 때만 돈다(PR 자동 검사). docs/tech-guide.md 3-4 "DB 테스트"

import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { designers, slots, slotWindowMenus, slotWindows } from '@/db/schema';
import { listItemKey, type ListItem } from '@/features/map/slot-list/types';
import {
  selectPublicShopProfile,
  selectShopSlots,
} from '@/app/(customer)/(tabs)/shops/[shopId]/queries';

import {
  createTestCustomer,
  createTestDesigner,
  createTestReservation,
  createTestShop,
  type TestShop,
  testSlot,
} from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../tests/db/test-db';
import { selectDesignerSlots } from './designer-slots';

afterAll(closeTestDb);

/** 매물(11/1)은 모두 게시 시각(10/30) 뒤, 시작 전 */
const NOW = new Date('2026-10-31T09:00:00+09:00');
const EMPTY = { shopId: null, items: [], hasMore: false };

type Designer = { designerId: string; designerName: string };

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
    .returning({ id: slots.id });
  return row.id;
}

/** 11/1 그 시각의 시간대 하나(서비스는 샵의 커트 하나, 디자이너는 넘긴 대로) */
async function insertWindow(
  tx: TestTx,
  shop: TestShop,
  start: string,
  end: string,
  designer: Designer | null,
) {
  const [window] = await tx
    .insert(slotWindows)
    .values({
      shopId: shop.shopId,
      startAt: new Date(`2026-11-01T${start}:00+09:00`),
      endAt: new Date(`2026-11-01T${end}:00+09:00`),
      publishAt: new Date('2026-10-30T13:00:00+09:00'),
      status: 'published',
      createdBy: shop.createdBy,
    })
    .returning({ id: slotWindows.id });
  await tx.insert(slotWindowMenus).values({
    windowId: window.id,
    menuId: shop.menuId,
    serviceType: 'cut',
    menuName: '커트',
    listPrice: 20000,
    durationMinutes: 60,
    discountRate: 10,
    salePrice: 18000,
    ...(designer ?? {}),
  });
  return window.id;
}

const keys = (items: ListItem[]) => items.map(listItemKey);

const designerSlots = (
  tx: TestTx,
  designerId: string,
  extra: { customerId?: string | null; exceptKey?: string | null } = {},
) =>
  selectDesignerSlots(tx, {
    designerId,
    customerId: extra.customerId ?? null,
    now: NOW,
    exceptKey: extra.exceptKey ?? null,
  });

/** 지수·민호 두 디자이너와 매물·시간대. 시작 순: 없음 9:30, 지수 10:00, 민호 10:30, 지수 11:00, 지수 시간대 13:00, 지수 19:00 */
async function seedShop(tx: TestTx) {
  const shop = await createTestShop(tx, { status: 'approved' });
  const jisu = {
    designerId: await createTestDesigner(tx, shop.shopId, '지수'),
    designerName: '지수',
  };
  const minho = {
    designerId: await createTestDesigner(tx, shop.shopId, '민호'),
    designerName: '민호',
  };
  const ids = {
    none: await insertSlot(tx, shop, '09:30', '10:30'),
    jisu1: await insertSlot(tx, shop, '10:00', '11:00', jisu),
    minho1: await insertSlot(tx, shop, '10:30', '11:30', minho),
    jisu2: await insertSlot(tx, shop, '11:00', '12:00', jisu),
    jisuWindow: await insertWindow(tx, shop, '13:00', '18:00', jisu),
    jisu3: await insertSlot(tx, shop, '19:00', '20:00', jisu),
  };
  return { shop, jisu, minho, ids };
}

describeDb('디자이너 프로필 창의 지금 올라온 매물 (C-312)', () => {
  it('그 디자이너의 매물(시간대 포함)만 시작이 가까운 순서로 3개까지 싣고, 더 있으면 알린다', async () => {
    await withRollback(async (tx) => {
      const { shop, jisu, minho, ids } = await seedShop(tx);

      const result = await designerSlots(tx, jisu.designerId);
      expect(result.shopId).toBe(shop.shopId);
      expect(keys(result.items)).toEqual([
        `slot:${ids.jisu1}`,
        `slot:${ids.jisu2}`,
        `window:${ids.jisuWindow}`,
      ]);
      expect(result.hasMore).toBe(true);

      // 민호는 매물 하나뿐. '정하지 않음' 매물과 지수 시간대는 어느 디자이너 창에도 없다
      const minhoResult = await designerSlots(tx, minho.designerId);
      expect(keys(minhoResult.items)).toEqual([`slot:${ids.minho1}`]);
      expect(minhoResult.hasMore).toBe(false);
    });
  });

  it('지금 보고 있는 매물·시간대(매물 상세·시간대 상세에서 연 창)는 빼고 3개를 채운다', async () => {
    await withRollback(async (tx) => {
      const { jisu, ids } = await seedShop(tx);

      const fromSlot = await designerSlots(tx, jisu.designerId, { exceptKey: `slot:${ids.jisu1}` });
      expect(keys(fromSlot.items)).toEqual([
        `slot:${ids.jisu2}`,
        `window:${ids.jisuWindow}`,
        `slot:${ids.jisu3}`,
      ]);
      expect(fromSlot.hasMore).toBe(false);

      const fromWindow = await designerSlots(tx, jisu.designerId, {
        exceptKey: `window:${ids.jisuWindow}`,
      });
      expect(keys(fromWindow.items)).toEqual([
        `slot:${ids.jisu1}`,
        `slot:${ids.jisu2}`,
        `slot:${ids.jisu3}`,
      ]);
    });
  });

  it('숨긴 디자이너와 손님에게 보이지 않는 샵(승인 전)의 디자이너는 id로 직접 불러도 빈 목록이다', async () => {
    await withRollback(async (tx) => {
      const { jisu } = await seedShop(tx);
      await tx.update(designers).set({ hiddenAt: NOW }).where(eq(designers.id, jisu.designerId));
      expect(await designerSlots(tx, jisu.designerId)).toEqual(EMPTY);

      const pending = await createTestShop(tx, { status: 'pending' });
      const pendingDesigner = {
        designerId: await createTestDesigner(tx, pending.shopId, '민호'),
        designerName: '민호',
      };
      await insertSlot(tx, pending, '10:00', '11:00', pendingDesigner);
      expect(await designerSlots(tx, pendingDesigner.designerId)).toEqual(EMPTY);
    });
  });

  it('신규 고객 전용 매물은 그 샵 이력이 있는 손님의 창에서 빠지고, 새 손님·비로그인에게는 보인다(C-306)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const jisu = {
        designerId: await createTestDesigner(tx, shop.shopId, '지수'),
        designerName: '지수',
      };
      const visited = await createTestCustomer(tx);
      const fresh = await createTestCustomer(tx);
      await createTestReservation(tx, shop, visited.customerId, '08:00', '09:00', 'completed');
      const onlyNew = await insertSlot(tx, shop, '10:00', '11:00', {
        ...jisu,
        newCustomerOnly: true,
      });
      const normal = await insertSlot(tx, shop, '12:00', '13:00', jisu);

      const seen = async (customerId: string | null) =>
        keys((await designerSlots(tx, jisu.designerId, { customerId })).items);
      expect(await seen(visited.customerId)).toEqual([`slot:${normal}`]);
      expect(await seen(fresh.customerId)).toEqual([`slot:${onlyNew}`, `slot:${normal}`]);
      expect(await seen(null)).toEqual([`slot:${onlyNew}`, `slot:${normal}`]);
    });
  });
});

describeDb('샵 프로필 지금 매물 디자이너 거르기 (C-312)', () => {
  it('디자이너로 거르면 그 디자이너의 매물과 그 디자이너 서비스가 든 시간대만, 거르지 않으면 모두 보인다', async () => {
    await withRollback(async (tx) => {
      const { shop, jisu, minho, ids } = await seedShop(tx);
      await insertWindow(tx, shop, '20:00', '22:00', minho);
      const profile = await selectPublicShopProfile(tx, { shopId: shop.shopId });
      if (!profile) throw new Error('승인된 샵이라 프로필이 있어야 한다');
      const list = async (designerId: string | null) =>
        keys(
          (await selectShopSlots(tx, { profile, customerId: null, now: NOW, designerId })).items,
        );

      expect(await list(jisu.designerId)).toEqual([
        `slot:${ids.jisu1}`,
        `slot:${ids.jisu2}`,
        `window:${ids.jisuWindow}`,
        `slot:${ids.jisu3}`,
      ]);
      const all = await list(null);
      expect(all).toHaveLength(7);
      expect(all.slice(0, 2)).toEqual([`slot:${ids.none}`, `slot:${ids.jisu1}`]);
    });
  });
});
