// 메뉴 추가·수정·숨김·순서가 그 샵 메뉴만 약속대로 바꾸는지 실제 DB로 본다(O3, S-106).
// 정가를 바꿔 저장하면 정가 변경 기록이 남는지도 본다(A-113. 기록은 DB 트리거가 남긴다).
// TEST_DATABASE_URL이 있을 때만 돈다(PR 자동 검사). docs/tech-guide.md 3-4 "DB 테스트"

import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { designers, menuPriceChanges, menus, slots } from '@/db/schema';

import { createTestDesigner, createTestShop, testSlot } from '../../../../../../tests/db/fixtures';
import {
  closeTestDb,
  describeDb,
  type TestTx,
  withRollback,
} from '../../../../../../tests/db/test-db';
import type { MenuValues } from './menu';
import {
  insertMenu,
  insertMenus,
  saveMenuOrder,
  selectMenu,
  selectMenus,
  selectShopCategory,
  setMenuHidden,
  updateMenu,
} from './menu-store';

afterAll(closeTestDb);

const now = new Date('2026-10-31T12:00:00+09:00');

const values = (overrides: Partial<MenuValues> = {}): MenuValues => ({
  serviceType: 'perm',
  name: '디지털 펌',
  listPrice: 80000,
  durationMinutes: 150,
  description: '커트 포함',
  designerName: null,
  extraOptions: [],
  ...overrides,
});

const names = async (tx: TestTx, shopId: string) =>
  (await selectMenus(tx, shopId)).map((menu) => `${menu.name}${menu.hidden ? '(숨김)' : ''}`);

/** 그 메뉴의 정가 변경 기록 [바꾸기 전, 바꾼 뒤]. 한 트랜잭션 안이라 기록 시각이 같아서 바꾸기 전 정가 순으로 본다 */
const priceChanges = async (tx: TestTx, menuId: string) =>
  (
    await tx
      .select()
      .from(menuPriceChanges)
      .where(eq(menuPriceChanges.menuId, menuId))
      .orderBy(menuPriceChanges.previousListPrice)
  ).map((row) => [row.previousListPrice, row.listPrice]);

describeDb('메뉴·가격표 (실제 DB)', () => {
  it('업종과 메뉴 목록을 읽고, 새 메뉴는 맨 뒤에 붙는다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      expect(await selectShopCategory(tx, shop.shopId)).toBe('hair');
      expect(await selectShopCategory(tx, crypto.randomUUID())).toBeNull();

      await insertMenu(tx, shop.shopId, values());
      const menus = await selectMenus(tx, shop.shopId);
      expect(menus.map((menu) => menu.name)).toEqual(['커트', '디지털 펌']);
      expect(menus[1]).toMatchObject({
        serviceType: 'perm',
        listPrice: 80000,
        durationMinutes: 150,
        description: '커트 포함',
        designerName: null,
        hidden: false,
      });
    });
  });

  it('추가 요금 옵션을 저장해 목록에서 같은 순서·id로 읽는다(S-111 ①)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const options = [
        { id: crypto.randomUUID(), name: '어깨 아래 기장', amount: 5000, group: '기장' },
        { id: crypto.randomUUID(), name: '클리닉 추가', amount: 20000 },
      ];
      const menuId = await insertMenu(tx, shop.shopId, values({ extraOptions: options }));
      const saved = await selectMenus(tx, shop.shopId);
      expect(saved.find((menu) => menu.id === menuId)?.extraOptions).toEqual(options);
      // 이 기능 전에 만든 메뉴는 옵션 없음(빈 목록)이다
      expect(saved.find((menu) => menu.id === shop.menuId)?.extraOptions).toEqual([]);
    });
  });

  it('디자이너 이름을 저장해 목록에서 읽고, 고칠 때 비우면 이름 없음으로 돌아간다(S-110)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const menuId = await insertMenu(tx, shop.shopId, values({ designerName: '지수' }));
      const named = await selectMenus(tx, shop.shopId);
      expect(named.find((menu) => menu.id === menuId)?.designerName).toBe('지수');

      expect(await updateMenu(tx, shop.shopId, menuId, values({ designerName: null }))).toBe(true);
      const cleared = await selectMenus(tx, shop.shopId);
      expect(cleared.find((menu) => menu.id === menuId)?.designerName).toBeNull();
    });
  });

  it('적은 디자이너 이름을 디자이너 목록과 이어 같이 저장하고, 없는 이름이면 디자이너도 만든다(연결 33)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const minji = await createTestDesigner(tx, shop.shopId, '민지');
      const designerOf = async (menuId: string) => {
        const [row] = await tx
          .select({ name: menus.designerName, id: menus.designerId })
          .from(menus)
          .where(eq(menus.id, menuId));
        return row;
      };

      const one = await insertMenu(tx, shop.shopId, values({ designerName: '민지' }));
      expect(await designerOf(one)).toEqual({ name: '민지', id: minji });

      // 한꺼번에 더할 때 같은 새 이름은 디자이너 한 명이다
      const [two, three, none] = await insertMenus(tx, shop.shopId, [
        values({ name: '볼륨 펌', designerName: '서연' }),
        values({ name: '셋팅 펌', designerName: '서연' }),
        values({ name: '매직' }),
      ]);
      const seoyeon = (await designerOf(two)).id;
      expect(seoyeon).not.toBeNull();
      expect(await designerOf(three)).toEqual({ name: '서연', id: seoyeon });
      expect(await designerOf(none)).toEqual({ name: null, id: null });

      // 고치면 디자이너도 바뀌고, 비우면 같이 비워진다
      await updateMenu(tx, shop.shopId, one, values({ designerName: '서연' }));
      expect(await designerOf(one)).toEqual({ name: '서연', id: seoyeon });
      await updateMenu(tx, shop.shopId, one, values({ designerName: null }));
      expect(await designerOf(one)).toEqual({ name: null, id: null });
    });
  });

  it('이름을 그대로 두고 메뉴 값만 고치면 숨긴 디자이너가 다시 보이지 않고, 이름만 저장돼 있던 메뉴는 디자이너를 잇는다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const hidden = await createTestDesigner(tx, shop.shopId, '민지', { hiddenAt: now });
      await tx
        .update(menus)
        .set({ designerName: '민지', designerId: hidden })
        .where(eq(menus.id, shop.menuId));
      await updateMenu(tx, shop.shopId, shop.menuId, values({ designerName: '민지' }));
      const [kept] = await tx.select().from(designers).where(eq(designers.id, hidden));
      expect(kept.hiddenAt).toEqual(now);

      // 0035 뒤 이 변경 전에 이름만 저장된 메뉴
      await tx.update(menus).set({ designerId: null }).where(eq(menus.id, shop.menuId));
      await updateMenu(tx, shop.shopId, shop.menuId, values({ designerName: '민지' }));
      const [menu] = await tx.select().from(menus).where(eq(menus.id, shop.menuId));
      expect(menu.designerId).toBe(hidden);
    });
  });

  it('다른 샵의 메뉴를 고치려 하면 막히고 디자이너도 만들지 않는다', async () => {
    await withRollback(async (tx) => {
      const mine = await createTestShop(tx);
      const other = await createTestShop(tx);
      expect(
        await updateMenu(tx, mine.shopId, other.menuId, values({ designerName: '민지' })),
      ).toBe(false);
      expect(await tx.select().from(designers).where(eq(designers.shopId, mine.shopId))).toEqual(
        [],
      );
    });
  });

  it('사진으로 고른 메뉴 여러 개를 준 순서대로 목록 맨 뒤에 한꺼번에 더한다(S-109)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const other = await createTestShop(tx);
      expect(await insertMenus(tx, shop.shopId, [])).toEqual([]);

      const ids = await insertMenus(tx, shop.shopId, [
        values({ name: '셋팅펌' }),
        values({ name: '뿌리 염색', serviceType: 'color', description: null }),
        values({ name: '두피 스케일링', serviceType: 'clinic' }),
      ]);
      expect(ids).toHaveLength(3);
      expect(await names(tx, shop.shopId)).toEqual([
        '커트',
        '셋팅펌',
        '뿌리 염색',
        '두피 스케일링',
      ]);
      expect((await selectMenus(tx, shop.shopId)).slice(1).map((menu) => menu.id)).toEqual(ids);
      // 다른 샵 목록에는 들어가지 않는다
      expect(await names(tx, other.shopId)).toEqual(['커트']);
    });
  });

  it('메뉴를 고쳐도 이미 올린 매물은 등록 당시 값 그대로다(D12)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      await tx.insert(slots).values(testSlot(shop, '10:00', '11:00'));

      expect(
        await updateMenu(tx, shop.shopId, shop.menuId, values({ name: '프리미엄 커트' })),
      ).toBe(true);
      expect(await names(tx, shop.shopId)).toEqual(['프리미엄 커트']);
      const [slot] = await tx.select().from(slots).where(eq(slots.shopId, shop.shopId));
      expect(slot).toMatchObject({ menuName: '커트', listPrice: 20000 });
    });
  });

  it('정가를 바꿔 저장하면 바꾸기 전·뒤 정가가 정가 변경 기록에 한 줄씩 남고, 정가가 그대로면 남지 않는다(A-113)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const menuId = await insertMenu(tx, shop.shopId, values());

      // 메뉴 저장은 정가가 그대로여도 정가까지 같은 값으로 다시 쓴다
      expect(
        await updateMenu(
          tx,
          shop.shopId,
          menuId,
          values({ name: '볼륨 펌', durationMinutes: 180 }),
        ),
      ).toBe(true);
      expect(await priceChanges(tx, menuId)).toEqual([]);

      expect(await updateMenu(tx, shop.shopId, menuId, values({ listPrice: 95000 }))).toBe(true);
      expect(await updateMenu(tx, shop.shopId, menuId, values({ listPrice: 90000 }))).toBe(true);
      expect(await priceChanges(tx, menuId)).toEqual([
        [80000, 95000],
        [95000, 90000],
      ]);
    });
  });

  it('메뉴를 새로 더하거나(하나씩·사진으로 여러 개) 다른 샵 메뉴를 고치려 하면 정가 변경 기록을 남기지 않는다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const other = await createTestShop(tx);
      const one = await insertMenu(tx, shop.shopId, values());
      const many = await insertMenus(tx, shop.shopId, [
        values({ name: '셋팅펌' }),
        values({ name: '뿌리 염색', serviceType: 'color', listPrice: 60000 }),
      ]);
      expect(await updateMenu(tx, shop.shopId, other.menuId, values({ listPrice: 99000 }))).toBe(
        false,
      );
      for (const menuId of [one, ...many, other.menuId]) {
        expect(await priceChanges(tx, menuId)).toEqual([]);
      }
    });
  });

  it('다른 샵의 메뉴는 고치거나 숨기거나 옮길 수 없다', async () => {
    await withRollback(async (tx) => {
      const mine = await createTestShop(tx);
      const other = await createTestShop(tx);
      expect(await updateMenu(tx, mine.shopId, other.menuId, values())).toBe(false);
      expect(await setMenuHidden(tx, mine.shopId, other.menuId, true, now)).toBe(false);
      // 내 메뉴 대신, 또는 내 메뉴와 같이 다른 샵 메뉴를 넣은 순서는 저장하지 않는다
      expect(await saveMenuOrder(tx, mine.shopId, [other.menuId])).toBe(false);
      expect(await saveMenuOrder(tx, mine.shopId, [other.menuId, mine.menuId])).toBe(false);
      expect(await selectMenu(tx, mine.shopId, other.menuId)).toBeNull();
      expect(await names(tx, other.shopId)).toEqual(['커트']);
    });
  });

  it('숨긴 메뉴는 뒤로 가고, 다시 보이면 보이는 목록 맨 뒤로 온다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      await insertMenu(tx, shop.shopId, values({ name: '펌' }));
      await insertMenu(tx, shop.shopId, values({ name: '염색', serviceType: 'color' }));

      await setMenuHidden(tx, shop.shopId, shop.menuId, true, now);
      expect(await names(tx, shop.shopId)).toEqual(['펌', '염색', '커트(숨김)']);
      expect(await selectMenu(tx, shop.shopId, shop.menuId)).toEqual({
        serviceType: 'cut',
        hidden: true,
      });

      await setMenuHidden(tx, shop.shopId, shop.menuId, false, now);
      expect(await names(tx, shop.shopId)).toEqual(['펌', '염색', '커트']);
    });
  });

  it('보이는 메뉴를 끌어 놓은 전체 순서대로 저장하고, 보이는 메뉴와 다르면 바꾸지 않는다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const perm = await insertMenu(tx, shop.shopId, values({ name: '펌' }));
      const color = await insertMenu(tx, shop.shopId, values({ name: '염색' }));

      expect(await saveMenuOrder(tx, shop.shopId, [color, shop.menuId, perm])).toBe(true);
      expect(await names(tx, shop.shopId)).toEqual(['염색', '커트', '펌']);
      expect(await saveMenuOrder(tx, shop.shopId, [perm, color, shop.menuId])).toBe(true);
      expect(await names(tx, shop.shopId)).toEqual(['펌', '염색', '커트']);

      // 숨긴 메뉴가 섞이거나(다른 창에서 숨김) 보이는 메뉴가 빠지면(다른 창에서 더함) 그대로다
      await setMenuHidden(tx, shop.shopId, perm, true, now);
      expect(await saveMenuOrder(tx, shop.shopId, [shop.menuId, perm, color])).toBe(false);
      expect(await saveMenuOrder(tx, shop.shopId, [shop.menuId])).toBe(false);
      expect(await names(tx, shop.shopId)).toEqual(['염색', '커트', '펌(숨김)']);
    });
  });
});
