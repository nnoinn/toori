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
import type { MenuDesignerChoice, MenuValues } from './menu';
import { type OpenedMenu, openedMenu } from './menu-edit';
import {
  editMenu,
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
  designer: { kind: 'none' },
  extraOptions: [],
  ...overrides,
});

const pick = (id: string): MenuDesignerChoice => ({ kind: 'pick', id });

/** 메뉴를 더하고 id를 돌려준다. 디자이너를 받지 못해 저장하지 않았으면 테스트를 멈춘다 */
async function add(tx: TestTx, shopId: string, value: MenuValues = values()): Promise<string> {
  const added = await insertMenu(tx, shopId, value);
  if (!added.ok) throw new Error(`메뉴를 더하지 못했어요: ${added.code}`);
  return added.id;
}

/** 메뉴 여러 개를 더하고 id를 같은 순서로 돌려준다 */
async function addMany(tx: TestTx, shopId: string, list: MenuValues[]): Promise<string[]> {
  const added = await insertMenus(tx, shopId, list);
  if (!added.ok) throw new Error(`메뉴를 더하지 못했어요: ${added.code}`);
  return added.ids;
}

/** 메뉴 줄에 저장된 디자이너 이름과 디자이너 */
const designerOf = async (tx: TestTx, menuId: string) => {
  const [row] = await tx
    .select({ name: menus.designerName, id: menus.designerId })
    .from(menus)
    .where(eq(menus.id, menuId));
  return row;
};

const SAVED = { ok: true };
const MENU_NOT_FOUND = { ok: false, code: 'MENU_NOT_FOUND' };
const designerMissing = (rows: number[]) => ({ ok: false, code: 'DESIGNER_NOT_FOUND', rows });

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

      await add(tx, shop.shopId);
      const menus = await selectMenus(tx, shop.shopId);
      expect(menus.map((menu) => menu.name)).toEqual(['커트', '디지털 펌']);
      expect(menus[1]).toMatchObject({
        serviceType: 'perm',
        listPrice: 80000,
        durationMinutes: 150,
        description: '커트 포함',
        designerName: null,
        designerId: null,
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
      const menuId = await add(tx, shop.shopId, values({ extraOptions: options }));
      const saved = await selectMenus(tx, shop.shopId);
      expect(saved.find((menu) => menu.id === menuId)?.extraOptions).toEqual(options);
      // 이 기능 전에 만든 메뉴는 옵션 없음(빈 목록)이다
      expect(saved.find((menu) => menu.id === shop.menuId)?.extraOptions).toEqual([]);
    });
  });

  it('목록에서 고른 디자이너는 지금 이름과 같이 저장해 목록에서 읽고, 고칠 때 정하지 않음으로 바꾸면 둘 다 비운다(S-414, DESIGNER-13)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const jisu = await createTestDesigner(tx, shop.shopId, '지수', { title: '실장' });

      const menuId = await add(tx, shop.shopId, values({ designer: pick(jisu) }));
      expect(await designerOf(tx, menuId)).toEqual({ name: '지수', id: jisu });
      const listed = await selectMenus(tx, shop.shopId);
      expect(listed.find((menu) => menu.id === menuId)).toMatchObject({
        designerName: '지수',
        designerId: jisu,
      });

      expect(await updateMenu(tx, shop.shopId, menuId, values())).toEqual(SAVED);
      expect(await designerOf(tx, menuId)).toEqual({ name: null, id: null });
    });
  });

  it('다른 샵의 디자이너나 숨긴 디자이너를 고르면 저장하지 않는다(DESIGNER-11)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const other = await createTestShop(tx);
      const minji = await createTestDesigner(tx, shop.shopId, '민지');
      const hidden = await createTestDesigner(tx, shop.shopId, '하늘', { hiddenAt: now });
      const theirs = await createTestDesigner(tx, other.shopId, '서연');

      expect(await insertMenu(tx, shop.shopId, values({ designer: pick(theirs) }))).toEqual(
        designerMissing([0]),
      );
      expect(await insertMenu(tx, shop.shopId, values({ designer: pick(hidden) }))).toEqual(
        designerMissing([0]),
      );
      // 여러 개 중 하나라도 받을 수 없으면 그 줄 번호를 알려 주고 아무것도 넣지 않는다
      expect(
        await insertMenus(tx, shop.shopId, [
          values({ name: '볼륨 펌', designer: pick(minji) }),
          values({ name: '셋팅 펌' }),
          values({ name: '매직', designer: pick(theirs) }),
        ]),
      ).toEqual(designerMissing([2]));
      expect(await names(tx, shop.shopId)).toEqual(['커트']);

      // 고칠 때도 같다. 메뉴는 그대로다
      expect(
        await updateMenu(tx, shop.shopId, shop.menuId, values({ designer: pick(theirs) })),
      ).toEqual(designerMissing([0]));
      expect(await designerOf(tx, shop.menuId)).toEqual({ name: null, id: null });
      expect(await names(tx, shop.shopId)).toEqual(['커트']);
    });
  });

  it('고칠 때 지금 디자이너를 그대로 두면 숨긴 디자이너여도 그대로이고 다시 보이지 않는다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const hidden = await createTestDesigner(tx, shop.shopId, '민지', { hiddenAt: now });
      await tx
        .update(menus)
        .set({ designerName: '민지', designerId: hidden })
        .where(eq(menus.id, shop.menuId));
      expect(
        await updateMenu(
          tx,
          shop.shopId,
          shop.menuId,
          values({ name: '프리미엄 커트', designer: pick(hidden) }),
        ),
      ).toEqual(SAVED);
      const [kept] = await tx.select().from(designers).where(eq(designers.id, hidden));
      expect(kept.hiddenAt).toEqual(now);
      expect(await designerOf(tx, shop.menuId)).toEqual({ name: '민지', id: hidden });

      // 다른 메뉴에서는 숨긴 디자이너를 고를 수 없다
      const perm = await add(tx, shop.shopId);
      expect(await updateMenu(tx, shop.shopId, perm, values({ designer: pick(hidden) }))).toEqual(
        designerMissing([0]),
      );
    });
  });

  it('다른 샵의 메뉴를 고치려 하면 막히고 그 메뉴는 그대로다', async () => {
    await withRollback(async (tx) => {
      const mine = await createTestShop(tx);
      const other = await createTestShop(tx);
      const minji = await createTestDesigner(tx, mine.shopId, '민지');
      expect(
        await updateMenu(tx, mine.shopId, other.menuId, values({ designer: pick(minji) })),
      ).toEqual(MENU_NOT_FOUND);
      expect(await names(tx, other.shopId)).toEqual(['커트']);
      expect(await designerOf(tx, other.menuId)).toEqual({ name: null, id: null });
    });
  });

  it('사진으로 고른 메뉴 여러 개를 준 순서대로 목록 맨 뒤에 한꺼번에 더한다(S-109)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const other = await createTestShop(tx);
      expect(await insertMenus(tx, shop.shopId, [])).toEqual({ ok: true, ids: [] });

      const ids = await addMany(tx, shop.shopId, [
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
      ).toEqual(SAVED);
      expect(await names(tx, shop.shopId)).toEqual(['프리미엄 커트']);
      const [slot] = await tx.select().from(slots).where(eq(slots.shopId, shop.shopId));
      expect(slot).toMatchObject({ menuName: '커트', listPrice: 20000 });
    });
  });

  it('정가를 바꿔 저장하면 바꾸기 전·뒤 정가가 정가 변경 기록에 한 줄씩 남고, 정가가 그대로면 남지 않는다(A-113)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const menuId = await add(tx, shop.shopId);

      // 메뉴 저장은 정가가 그대로여도 정가까지 같은 값으로 다시 쓴다
      expect(
        await updateMenu(
          tx,
          shop.shopId,
          menuId,
          values({ name: '볼륨 펌', durationMinutes: 180 }),
        ),
      ).toEqual(SAVED);
      expect(await priceChanges(tx, menuId)).toEqual([]);

      expect(await updateMenu(tx, shop.shopId, menuId, values({ listPrice: 95000 }))).toEqual(
        SAVED,
      );
      expect(await updateMenu(tx, shop.shopId, menuId, values({ listPrice: 90000 }))).toEqual(
        SAVED,
      );
      expect(await priceChanges(tx, menuId)).toEqual([
        [80000, 95000],
        [95000, 90000],
      ]);
    });
  });

  it('수정 창을 연 사이 다른 사람이 고쳤으면 저장하지 않고 먼저 고친 값을 남긴다. 지금 값으로 다시 열면 저장된다(SLOT-19)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const options = [{ id: crypto.randomUUID(), name: '기장 추가', amount: 10000 }];
      const menuId = await add(tx, shop.shopId, values({ extraOptions: options }));
      const read = async () => {
        const menu = (await selectMenus(tx, shop.shopId)).find((item) => item.id === menuId)!;
        return openedMenu(menu);
      };
      const opened = await read();
      const edit = (change: Partial<MenuValues>, from: OpenedMenu | undefined) =>
        editMenu(tx, shop.shopId, menuId, values({ extraOptions: options, ...change }), from);

      // 원장님이 정가를 바꾼 뒤, 예전 화면을 열어 둔 매니저가 소요 시간만 바꿔 저장한다
      expect(await edit({ listPrice: 95000 }, opened)).toEqual(SAVED);
      const blocked = { ok: false, code: 'EDITED_BY_OTHER' };
      expect(await edit({ durationMinutes: 180 }, opened)).toEqual(blocked);
      expect(await edit({ durationMinutes: 180 }, undefined)).toEqual(blocked);
      expect(await read()).toEqual({ ...opened, listPrice: 95000 });

      // 답을 받지 못해 같은 값을 다시 누른 것은 막지 않는다
      expect(await edit({ listPrice: 95000 }, opened)).toEqual(SAVED);
      expect(await edit({ listPrice: 95000, durationMinutes: 180 }, await read())).toEqual(SAVED);
      expect(await read()).toEqual({ ...opened, listPrice: 95000, durationMinutes: 180 });
    });
  });

  it('다른 샵의 메뉴는 수정 창의 저장으로도 고칠 수 없다', async () => {
    await withRollback(async (tx) => {
      const [mine, other] = [await createTestShop(tx), await createTestShop(tx)];
      const [menu] = await selectMenus(tx, other.shopId);
      expect(await editMenu(tx, mine.shopId, other.menuId, values(), openedMenu(menu))).toEqual(
        MENU_NOT_FOUND,
      );
      expect(await selectMenus(tx, other.shopId)).toEqual([menu]);
    });
  });

  it('메뉴를 새로 더하거나(하나씩·사진으로 여러 개) 다른 샵 메뉴를 고치려 하면 정가 변경 기록을 남기지 않는다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const other = await createTestShop(tx);
      const one = await add(tx, shop.shopId);
      const many = await addMany(tx, shop.shopId, [
        values({ name: '셋팅펌' }),
        values({ name: '뿌리 염색', serviceType: 'color', listPrice: 60000 }),
      ]);
      expect(await updateMenu(tx, shop.shopId, other.menuId, values({ listPrice: 99000 }))).toEqual(
        MENU_NOT_FOUND,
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
      expect(await updateMenu(tx, mine.shopId, other.menuId, values())).toEqual(MENU_NOT_FOUND);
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
      await add(tx, shop.shopId, values({ name: '펌' }));
      await add(tx, shop.shopId, values({ name: '염색', serviceType: 'color' }));

      await setMenuHidden(tx, shop.shopId, shop.menuId, true, now);
      expect(await names(tx, shop.shopId)).toEqual(['펌', '염색', '커트(숨김)']);
      expect(await selectMenu(tx, shop.shopId, shop.menuId)).toEqual({
        serviceType: 'cut',
        hidden: true,
        designerHidden: false,
      });

      await setMenuHidden(tx, shop.shopId, shop.menuId, false, now);
      expect(await names(tx, shop.shopId)).toEqual(['펌', '염색', '커트']);
    });
  });

  it('보이는 메뉴를 끌어 놓은 전체 순서대로 저장하고, 보이는 메뉴와 다르면 바꾸지 않는다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const perm = await add(tx, shop.shopId, values({ name: '펌' }));
      const color = await add(tx, shop.shopId, values({ name: '염색' }));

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
