// 디자이너 더하기 흐름의 저장(S-414, 12/20)을 실제 DB로 본다.
// 가져오기: 그 샵의 보이는 메뉴만 이 디자이너의 새 메뉴로 복사하고 원래 메뉴는 그대로다. 정가·소요 시간은 고친 값, 옵션은 새 id다.
// 옮기기: 그 샵의 보이는 '정하지 않음' 메뉴만 그 샵의 보이는 디자이너에게 옮긴다. 하나라도 안 되면 아무것도 바꾸지 않는다.
// TEST_DATABASE_URL이 있을 때만 돈다(PR 자동 검사). docs/tech-guide.md 3-4 "DB 테스트"

import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { menus } from '@/db/schema';

import { createTestDesigner, createTestShop } from '../../../../../../tests/db/fixtures';
import {
  closeTestDb,
  describeDb,
  type TestTx,
  withRollback,
} from '../../../../../../tests/db/test-db';
import type { MenuValues } from '../menu/menu';
import { insertMenus, selectMenus } from '../menu/menu-store';
import { importMenusInDb, moveUnassignedMenusInDb } from './add-flow-store';

afterAll(closeTestDb);

const OPTION_ID = '66666666-6666-4666-8666-666666666666';

const values = (overrides: Partial<MenuValues> = {}): MenuValues => ({
  serviceType: 'perm',
  name: '디지털 펌',
  listPrice: 80000,
  durationMinutes: 150,
  description: '커트 포함',
  designer: { kind: 'none' },
  extraOptions: [{ id: OPTION_ID, name: '어깨 아래 기장', amount: 20000, group: '기장' }],
  ...overrides,
});

async function addMenus(tx: TestTx, shopId: string, list: MenuValues[]): Promise<string[]> {
  const added = await insertMenus(tx, shopId, list);
  if (!added.ok) throw new Error(`메뉴를 더하지 못했어요: ${added.code}`);
  return added.ids;
}

/** 샵 메뉴를 비교하기 쉬운 모양으로(순서대로) */
const menuRows = async (tx: TestTx, shopId: string) =>
  (await selectMenus(tx, shopId)).map((menu) => ({
    id: menu.id,
    name: menu.name,
    serviceType: menu.serviceType,
    listPrice: menu.listPrice,
    durationMinutes: menu.durationMinutes,
    description: menu.description,
    designerId: menu.designerId,
    designerName: menu.designerName,
    optionIds: menu.extraOptions.map((option) => option.id),
    optionNames: menu.extraOptions.map((option) => option.name),
  }));

const hide = (tx: TestTx, menuId: string) =>
  tx.update(menus).set({ hiddenAt: new Date() }).where(eq(menus.id, menuId));

describeDb('디자이너 더하기 흐름: 메뉴 가져오기 (실제 DB)', () => {
  it('고른 메뉴를 이 디자이너의 새 메뉴로 복사한다. 정가·소요 시간은 고친 값, 나머지는 그대로, 옵션은 새 id이고 원래 메뉴는 그대로다', async () => {
    await withRollback(async (tx) => {
      const { shopId } = await createTestShop(tx);
      const minji = await createTestDesigner(tx, shopId, '민지', { title: '실장' });
      const jisu = await createTestDesigner(tx, shopId, '지수', { sortOrder: 1 });
      const [perm, cut] = await addMenus(tx, shopId, [
        values(),
        values({
          serviceType: 'cut',
          name: '여성 커트',
          listPrice: 25000,
          durationMinutes: 60,
          description: null,
          designer: { kind: 'pick', id: jisu },
          extraOptions: [],
        }),
      ]);
      const before = await menuRows(tx, shopId);

      const result = await importMenusInDb(tx, shopId, 'hair', minji, [
        { menuId: perm, listPrice: '90,000', durationMinutes: 180 },
        { menuId: cut, listPrice: '30000', durationMinutes: 60 },
      ]);
      expect(result).toMatchObject({ ok: true });
      if (!result.ok) return;
      expect(result.ids).toHaveLength(2);

      const after = await menuRows(tx, shopId);
      // 원래 메뉴(테스트 샵을 만들 때 생긴 메뉴 포함)는 하나도 바뀌지 않았고, 가져온 메뉴는 그 뒤에 붙는다
      expect(after.slice(0, before.length)).toEqual(before);
      expect(after).toHaveLength(before.length + 2);
      const [newPerm, newCut] = after.slice(before.length);
      expect(newPerm).toMatchObject({
        id: result.ids[0],
        name: '디지털 펌',
        serviceType: 'perm',
        listPrice: 90000,
        durationMinutes: 180,
        description: '커트 포함',
        designerId: minji,
        designerName: '민지',
        optionNames: ['어깨 아래 기장'],
      });
      // 옵션은 같은 내용이지만 원래 메뉴의 옵션과 id가 다르다(예약에 남는 옵션 id가 겹치지 않게)
      expect(newPerm.optionIds).toHaveLength(1);
      expect(newPerm.optionIds[0]).not.toBe(OPTION_ID);
      expect(newCut).toMatchObject({
        id: result.ids[1],
        name: '여성 커트',
        listPrice: 30000,
        description: null,
        designerId: minji,
        designerName: '민지',
        optionIds: [],
      });
    });
  });

  it('다른 샵 메뉴나 숨긴 메뉴를 고르면 아무것도 복사하지 않는다(MENU_CHANGED)', async () => {
    await withRollback(async (tx) => {
      const { shopId } = await createTestShop(tx);
      const other = await createTestShop(tx);
      const minji = await createTestDesigner(tx, shopId, '민지');
      const [mine, hidden] = await addMenus(tx, shopId, [values(), values({ name: '숨긴 펌' })]);
      await hide(tx, hidden);
      const [otherMenu] = await addMenus(tx, other.shopId, [values({ name: '남의 펌' })]);
      const before = await menuRows(tx, shopId);
      const otherBefore = await menuRows(tx, other.shopId);

      for (const wrong of [otherMenu, hidden]) {
        expect(
          await importMenusInDb(tx, shopId, 'hair', minji, [
            { menuId: mine, listPrice: '80000', durationMinutes: 150 },
            { menuId: wrong, listPrice: '80000', durationMinutes: 150 },
          ]),
        ).toEqual({ ok: false, code: 'MENU_CHANGED' });
      }
      expect(await menuRows(tx, shopId)).toEqual(before);
      expect(await menuRows(tx, other.shopId)).toEqual(otherBefore);
    });
  });

  it('다른 샵의 디자이너나 숨긴 디자이너에게는 복사하지 않는다(DESIGNER_NOT_FOUND)', async () => {
    await withRollback(async (tx) => {
      const { shopId } = await createTestShop(tx);
      const other = await createTestShop(tx);
      const otherDesigner = await createTestDesigner(tx, other.shopId, '남의 디자이너');
      const hiddenDesigner = await createTestDesigner(tx, shopId, '숨긴 디자이너', {
        hiddenAt: new Date(),
      });
      const [mine] = await addMenus(tx, shopId, [values()]);
      const before = await menuRows(tx, shopId);

      for (const designerId of [otherDesigner, hiddenDesigner]) {
        expect(
          await importMenusInDb(tx, shopId, 'hair', designerId, [
            { menuId: mine, listPrice: '80000', durationMinutes: 150 },
          ]),
        ).toEqual({ ok: false, code: 'DESIGNER_NOT_FOUND' });
      }
      expect(await menuRows(tx, shopId)).toEqual(before);
      expect(await menuRows(tx, other.shopId)).toHaveLength(1);
    });
  });

  it('고친 정가가 메뉴 규칙에 맞지 않는 줄이 있으면 그 줄 오류만 돌려주고 아무것도 복사하지 않는다', async () => {
    await withRollback(async (tx) => {
      const { shopId } = await createTestShop(tx);
      const minji = await createTestDesigner(tx, shopId, '민지');
      const [perm, cut] = await addMenus(tx, shopId, [values(), values({ name: '커트' })]);
      const before = await menuRows(tx, shopId);

      const result = await importMenusInDb(tx, shopId, 'hair', minji, [
        { menuId: perm, listPrice: '80000', durationMinutes: 150 },
        { menuId: cut, listPrice: '', durationMinutes: 60 },
      ]);
      expect(result).toMatchObject({ ok: false, code: 'INVALID_INPUT' });
      if (result.ok || result.code !== 'INVALID_INPUT') return;
      expect(result.rows[0]).toBeNull();
      expect(result.rows[1]?.listPrice).toEqual(expect.any(String));
      expect(await menuRows(tx, shopId)).toEqual(before);
    });
  });
});

describeDb("디자이너 더하기 흐름: '정하지 않음' 메뉴 옮기기 (실제 DB)", () => {
  it('고른 정하지 않음 메뉴만 고른 디자이너에게 옮기고(이름·id), 나머지 메뉴는 그대로다', async () => {
    await withRollback(async (tx) => {
      const { shopId } = await createTestShop(tx);
      const minji = await createTestDesigner(tx, shopId, '민지');
      const owner = await createTestDesigner(tx, shopId, '테스트 원장', {
        title: '원장',
        sortOrder: 1,
      });
      const [a, b, keep] = await addMenus(tx, shopId, [
        values({ name: 'A' }),
        values({ name: 'B' }),
        values({ name: '그대로' }),
      ]);

      expect(
        await moveUnassignedMenusInDb(tx, shopId, [
          { menuId: a, designerId: minji },
          { menuId: b, designerId: owner },
        ]),
      ).toEqual({ ok: true, count: 2 });
      // 테스트 샵을 만들 때 생긴 메뉴는 빼고 이 테스트가 더한 메뉴만 본다
      const rows = (await menuRows(tx, shopId)).filter((row) => [a, b, keep].includes(row.id));
      expect(rows.map((row) => [row.name, row.designerName, row.designerId])).toEqual([
        ['A', '민지', minji],
        ['B', '테스트 원장', owner],
        ['그대로', null, null],
      ]);
      expect(rows.find((row) => row.id === keep)?.designerId).toBeNull();
    });
  });

  it('이미 디자이너가 있거나 숨긴 메뉴, 다른 샵 메뉴가 섞이면 아무것도 옮기지 않는다(MENU_CHANGED)', async () => {
    await withRollback(async (tx) => {
      const { shopId } = await createTestShop(tx);
      const other = await createTestShop(tx);
      const minji = await createTestDesigner(tx, shopId, '민지');
      const [open, assigned, hidden] = await addMenus(tx, shopId, [
        values({ name: '정하지 않음' }),
        values({ name: '민지 메뉴', designer: { kind: 'pick', id: minji } }),
        values({ name: '숨긴 메뉴' }),
      ]);
      await hide(tx, hidden);
      const [otherMenu] = await addMenus(tx, other.shopId, [values({ name: '남의 메뉴' })]);
      const before = await menuRows(tx, shopId);
      const otherBefore = await menuRows(tx, other.shopId);

      for (const wrong of [assigned, hidden, otherMenu]) {
        expect(
          await moveUnassignedMenusInDb(tx, shopId, [
            { menuId: open, designerId: minji },
            { menuId: wrong, designerId: minji },
          ]),
        ).toEqual({ ok: false, code: 'MENU_CHANGED' });
      }
      expect(await menuRows(tx, shopId)).toEqual(before);
      expect(await menuRows(tx, other.shopId)).toEqual(otherBefore);
    });
  });

  it('다른 샵의 디자이너나 숨긴 디자이너에게는 옮기지 않는다(DESIGNER_NOT_FOUND)', async () => {
    await withRollback(async (tx) => {
      const { shopId } = await createTestShop(tx);
      const other = await createTestShop(tx);
      const otherDesigner = await createTestDesigner(tx, other.shopId, '남의 디자이너');
      const hiddenDesigner = await createTestDesigner(tx, shopId, '숨긴 디자이너', {
        hiddenAt: new Date(),
      });
      const [open] = await addMenus(tx, shopId, [values()]);
      const before = await menuRows(tx, shopId);

      for (const designerId of [otherDesigner, hiddenDesigner]) {
        expect(await moveUnassignedMenusInDb(tx, shopId, [{ menuId: open, designerId }])).toEqual({
          ok: false,
          code: 'DESIGNER_NOT_FOUND',
        });
      }
      expect(await menuRows(tx, shopId)).toEqual(before);
    });
  });
});
