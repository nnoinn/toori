// 디자이너 더하기 흐름의 '서비스 고르기' 저장(S-414, 12/22 #942)을 실제 DB로 본다.
// 그 이름의 첫 메뉴를 본떠 이 디자이너 몫을 하나 더 만든다. 원래 메뉴는 '정하지 않음'이어도 그대로다(DESIGNER-17).
// 원장님 프로필(ownerProfile)일 때만 '정하지 않음' 메뉴를 옮긴다.
// 정가·소요 시간은 고친 값이고, 하나라도 안 되면 아무것도 바꾸지 않는다.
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
import { saveServicesInDb } from './add-flow-store';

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

const pick = (menuId: string, listPrice = '80000', durationMinutes = 150) => ({
  menuId,
  listPrice,
  durationMinutes,
});

describeDb('디자이너 더하기 흐름: 서비스 고르기 저장 (실제 DB)', () => {
  it('디자이너를 더하면서 다른 정가로 골라도 정하지 않음 메뉴는 정가와 디자이너가 그대로고 그 디자이너 몫이 하나 더 생긴다(DESIGNER-17)', async () => {
    await withRollback(async (tx) => {
      const { shopId } = await createTestShop(tx);
      const jisu = await createTestDesigner(tx, shopId, '지수');
      const [cut] = await addMenus(tx, shopId, [
        values({ name: '여성 커트', listPrice: 25000, durationMinutes: 60 }),
      ]);
      const before = await menuRows(tx, shopId);

      expect(
        await saveServicesInDb(tx, shopId, 'hair', jisu, [pick(cut, '20,000', 45)], false),
      ).toEqual({ ok: true, count: 1 });

      const after = await menuRows(tx, shopId);
      expect(after.slice(0, before.length)).toEqual(before);
      expect(before.find((row) => row.id === cut)).toMatchObject({
        listPrice: 25000,
        designerId: null,
      });
      expect(after.slice(before.length)).toEqual([
        expect.objectContaining({
          name: '여성 커트',
          listPrice: 20000,
          durationMinutes: 45,
          designerId: jisu,
          designerName: '지수',
        }),
      ]);
    });
  });

  it('원장님 프로필이면 정하지 않음 메뉴는 옮기고 없으면 첫 메뉴를 본떠 하나 더 만든다. 정가·소요 시간은 고친 값이고 고르지 않은 메뉴와 본뜬 메뉴는 그대로다', async () => {
    await withRollback(async (tx) => {
      const { shopId } = await createTestShop(tx);
      const jisu = await createTestDesigner(tx, shopId, '지수');
      const minho = await createTestDesigner(tx, shopId, '민호', { sortOrder: 1 });
      const minji = await createTestDesigner(tx, shopId, '민지', { sortOrder: 2 });
      const by = (id: string) => ({ designer: { kind: 'pick' as const, id } });
      const [permJisu, permOpen, cutJisu, cutMinho, keep] = await addMenus(tx, shopId, [
        values(by(jisu)),
        values(),
        values({ name: '여성 커트', listPrice: 25000, durationMinutes: 60, ...by(jisu) }),
        values({ name: '여성 커트', listPrice: 27000, durationMinutes: 60, ...by(minho) }),
        values({ name: '고르지 않은 펌' }),
      ]);
      const before = await menuRows(tx, shopId);

      expect(
        await saveServicesInDb(
          tx,
          shopId,
          'hair',
          minji,
          [pick(permOpen, '90,000', 180), pick(cutJisu, '30000', 90)],
          true,
        ),
      ).toEqual({ ok: true, count: 2 });

      const after = await menuRows(tx, shopId);
      const minjiColumns = { designerId: minji, designerName: '민지' };
      // 옮긴 메뉴는 같은 줄에서 디자이너와 고친 값만 바뀌고(옵션 id도 그대로), 나머지 메뉴는 하나도 바뀌지 않았다
      expect(after.slice(0, before.length)).toEqual(
        before.map((row) =>
          row.id === permOpen
            ? { ...row, listPrice: 90000, durationMinutes: 180, ...minjiColumns }
            : row,
        ),
      );
      expect(after.filter((row) => [permJisu, cutMinho, keep].includes(row.id))).toHaveLength(3);
      // 정하지 않음 메뉴가 없는 서비스만 하나 더 생긴다. 옵션은 같은 내용의 새 옵션이다
      expect(after).toHaveLength(before.length + 1);
      const added = after[before.length];
      expect(added).toMatchObject({
        name: '여성 커트',
        serviceType: 'perm',
        listPrice: 30000,
        durationMinutes: 90,
        description: '커트 포함',
        optionNames: ['어깨 아래 기장'],
        ...minjiColumns,
      });
      expect(added.optionIds).toHaveLength(1);
      expect(added.optionIds[0]).not.toBe(OPTION_ID);
    });
  });

  it('1인 샵 원장님이 정하지 않음 메뉴를 모두 골라도 메뉴가 두 벌이 되지 않는다', async () => {
    await withRollback(async (tx) => {
      const { shopId } = await createTestShop(tx);
      const owner = await createTestDesigner(tx, shopId, '테스트 원장', { title: '원장' });
      await addMenus(tx, shopId, [values({ name: 'A' }), values({ name: 'B' })]);
      const before = await menuRows(tx, shopId);
      const open = before.filter((row) => row.designerId === null);
      expect(open.length).toBeGreaterThanOrEqual(2);

      expect(
        await saveServicesInDb(
          tx,
          shopId,
          'hair',
          owner,
          open.map((row) => pick(row.id, String(row.listPrice), row.durationMinutes)),
          true,
        ),
      ).toEqual({ ok: true, count: open.length });
      expect(await menuRows(tx, shopId)).toEqual(
        before.map((row) =>
          row.designerId === null
            ? { ...row, designerId: owner, designerName: '테스트 원장' }
            : row,
        ),
      );
    });
  });

  it('다른 샵 메뉴, 숨긴 메뉴, 그사이 그 줄의 메뉴가 아니게 된 메뉴가 섞이면 아무것도 바꾸지 않는다(MENU_CHANGED)', async () => {
    await withRollback(async (tx) => {
      const { shopId } = await createTestShop(tx);
      const other = await createTestShop(tx);
      const minji = await createTestDesigner(tx, shopId, '민지');
      const jisu = await createTestDesigner(tx, shopId, '지수', { sortOrder: 1 });
      const [mine, hidden, cutJisu, , already] = await addMenus(tx, shopId, [
        values(),
        values({ name: '숨긴 펌' }),
        // 화면을 연 뒤 같은 이름의 '정하지 않음' 메뉴가 생기면, 원장님 프로필은 본뜨지 않고 그 메뉴를 옮겨야 한다
        values({ name: '여성 커트', designer: { kind: 'pick', id: jisu } }),
        values({ name: '여성 커트' }),
        values({ name: '이미 민지 메뉴', designer: { kind: 'pick', id: minji } }),
      ]);
      await hide(tx, hidden);
      const [otherMenu] = await addMenus(tx, other.shopId, [values({ name: '남의 펌' })]);
      const before = await menuRows(tx, shopId);
      const otherBefore = await menuRows(tx, other.shopId);

      for (const wrong of [otherMenu, hidden, cutJisu, already]) {
        expect(
          await saveServicesInDb(tx, shopId, 'hair', minji, [pick(mine), pick(wrong)], true),
        ).toEqual({ ok: false, code: 'MENU_CHANGED' });
      }
      expect(await menuRows(tx, shopId)).toEqual(before);
      expect(await menuRows(tx, other.shopId)).toEqual(otherBefore);
    });
  });

  it('다른 샵의 디자이너나 숨긴 디자이너에게는 옮기지도 만들지도 않는다(DESIGNER_NOT_FOUND)', async () => {
    await withRollback(async (tx) => {
      const { shopId } = await createTestShop(tx);
      const other = await createTestShop(tx);
      const jisu = await createTestDesigner(tx, shopId, '지수');
      const otherDesigner = await createTestDesigner(tx, other.shopId, '남의 디자이너');
      const hiddenDesigner = await createTestDesigner(tx, shopId, '숨긴 디자이너', {
        hiddenAt: new Date(),
      });
      const [open, jisuMenu] = await addMenus(tx, shopId, [
        values(),
        values({ name: '지수 펌', designer: { kind: 'pick', id: jisu } }),
      ]);
      const before = await menuRows(tx, shopId);
      const otherBefore = await menuRows(tx, other.shopId);

      for (const designerId of [otherDesigner, hiddenDesigner]) {
        for (const menuId of [open, jisuMenu]) {
          expect(
            await saveServicesInDb(tx, shopId, 'hair', designerId, [pick(menuId)], false),
          ).toEqual({
            ok: false,
            code: 'DESIGNER_NOT_FOUND',
          });
        }
      }
      expect(await menuRows(tx, shopId)).toEqual(before);
      expect(await menuRows(tx, other.shopId)).toEqual(otherBefore);
    });
  });

  it('고친 정가가 메뉴 규칙에 맞지 않는 줄이 있으면 그 줄 오류만 돌려주고 아무것도 바꾸지 않는다', async () => {
    await withRollback(async (tx) => {
      const { shopId } = await createTestShop(tx);
      const minji = await createTestDesigner(tx, shopId, '민지');
      const [perm, cut] = await addMenus(tx, shopId, [values(), values({ name: '여성 커트' })]);
      const before = await menuRows(tx, shopId);

      const result = await saveServicesInDb(
        tx,
        shopId,
        'hair',
        minji,
        [pick(perm), pick(cut, '')],
        false,
      );
      expect(result).toMatchObject({ ok: false, code: 'INVALID_INPUT' });
      if (result.ok || result.code !== 'INVALID_INPUT') return;
      expect(result.rows[0]).toBeNull();
      expect(result.rows[1]?.listPrice).toEqual(expect.any(String));
      expect(await menuRows(tx, shopId)).toEqual(before);
    });
  });
});
