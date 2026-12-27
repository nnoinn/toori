// 디자이너 계정이 자기 디자이너의 매물만 올리고 고치고 마감하고 다시 올리는지 실제 DB로 본다(S-415 권한 표, MEMBER-06·07).
// 기댓값은 docs/stage3-spec.md S-415: 다른 디자이너와 '정하지 않음' 매물·메뉴는 다루지 않고, 매니저는 샵 전체를 다룬다.
// TEST_DATABASE_URL이 있을 때만 돈다(PR 자동 검사). docs/tech-guide.md 3-4 "DB 테스트"

import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { menus, slots } from '@/db/schema';

import {
  createTestShop,
  designerNamed,
  designerScope,
  ownerScope,
  type TestShop,
  testSlot,
} from '../../../../../tests/db/fixtures';
import {
  closeTestDb,
  describeDb,
  type TestTx,
  withRollback,
} from '../../../../../tests/db/test-db';
import { relistSlotInDb, selectSlotForRelist } from './relist-store';
import { createSlotInDb } from './slot-create-store';
import { validateSlotDraft } from './slot-draft-store';
import { openedValues } from './slot-edit';
import { closeSlotInDb, selectSlotForEdit, updateSlotInDb } from './slot-edit-store';
import { selectSlotFormData } from './slot-form-data';
import { selectSlotPresetRows } from './slot-preset-store';

afterAll(closeTestDb);

// 매물 날짜(2026-11-01, testSlot) 전날 낮. 11/01 전체가 48시간 안이다
const now = new Date('2026-10-31T12:00:00+09:00');
const input = (menuId: string, hm: string) => ({
  menuId,
  startAt: new Date(`2026-11-01T${hm}:00+09:00`).toISOString(),
  discountRate: 20,
  newCustomerOnly: false,
});

async function addMenu(
  tx: TestTx,
  shop: TestShop,
  name: string,
  designer: { designerName: string | null; designerId: string | null },
) {
  const [row] = await tx
    .insert(menus)
    .values({
      shopId: shop.shopId,
      serviceType: 'cut',
      name,
      listPrice: 20000,
      durationMinutes: 60,
      sortOrder: 1,
      ...designer,
    })
    .returning({ id: menus.id });
  return row.id;
}

/** 지수·민호와 '정하지 않음' 메뉴(shop.menuId)가 있는 샵. mine은 지수 계정, manager는 매니저 계정의 범위다 */
async function shopOfTwo(tx: TestTx) {
  const shop = await createTestShop(tx);
  const jisu = await designerNamed(tx, shop.shopId, '지수');
  const minho = await designerNamed(tx, shop.shopId, '민호');
  const jisuMenuId = await addMenu(tx, shop, '지수 커트', jisu);
  const minhoMenuId = await addMenu(tx, shop, '민호 커트', minho);
  const add = async (start: string, end: string, extra: Partial<typeof slots.$inferInsert>) => {
    const [row] = await tx
      .insert(slots)
      .values(testSlot(shop, start, end, extra))
      .returning({ id: slots.id });
    return row.id;
  };
  return {
    shop,
    jisuMenuId,
    minhoMenuId,
    addJisu: (start: string, end: string, extra: Partial<typeof slots.$inferInsert> = {}) =>
      add(start, end, { ...jisu, menuId: jisuMenuId, ...extra }),
    addMinho: (start: string, end: string, extra: Partial<typeof slots.$inferInsert> = {}) =>
      add(start, end, { ...minho, menuId: minhoMenuId, ...extra }),
    addUnassigned: (start: string, end: string, extra: Partial<typeof slots.$inferInsert> = {}) =>
      add(start, end, extra),
    mine: designerScope(shop.shopId, jisu.designerId!),
    manager: { ...ownerScope(shop.shopId), role: 'manager' } as const,
  };
}

/** 수정 화면이 보내는 값: 고칠 값과 화면을 연 때의 값(SLOT-19) */
const editOf = async (tx: TestTx, slotId: string, value: ReturnType<typeof input>) => {
  const [row] = await tx.select().from(slots).where(eq(slots.id, slotId));
  return { ...value, opened: openedValues(row) };
};

const statusOf = async (tx: TestTx, slotId: string) => {
  const [row] = await tx.select({ status: slots.status }).from(slots).where(eq(slots.id, slotId));
  return row.status;
};

const NOT_FOUND = { ok: false, error: { code: 'SLOT_NOT_FOUND' } };
const MENU_NOT_FOUND = { ok: false, error: { code: 'MENU_NOT_FOUND' } };

describeDb('디자이너 계정의 매물 다루기 (실제 DB, S-415)', () => {
  it('자기 매물은 고치고 마감하고, 다른 디자이너와 정하지 않음 매물은 없는 매물로 답하고 그대로 둔다', async () => {
    await withRollback(async (tx) => {
      const { shop, mine, jisuMenuId, addJisu, addMinho, addUnassigned } = await shopOfTwo(tx);
      const own = await addJisu('10:00', '11:00');
      const others = [await addMinho('12:00', '13:00'), await addUnassigned('14:00', '15:00')];

      for (const slotId of others) {
        expect(await selectSlotForEdit(tx, mine, slotId)).toBeNull();
        const edit = await editOf(tx, slotId, input(jisuMenuId, '17:00'));
        expect(await updateSlotInDb(tx, mine, slotId, edit, now)).toMatchObject(NOT_FOUND);
        expect(await closeSlotInDb(tx, mine, slotId, 'other', now)).toMatchObject(NOT_FOUND);
        expect(await statusOf(tx, slotId)).toBe('published');
        // 같은 매물을 원장님은 볼 수 있다(찾지 못한 이유가 디자이너 확인이다)
        expect(await selectSlotForEdit(tx, ownerScope(shop.shopId), slotId)).not.toBeNull();
      }

      const edit = await editOf(tx, own, input(jisuMenuId, '17:00'));
      expect(await updateSlotInDb(tx, mine, own, edit, now)).toMatchObject({
        ok: true,
        data: { salePrice: 16000 },
      });
      expect(await closeSlotInDb(tx, mine, own, 'other', now)).toEqual({
        ok: true,
        data: { reason: 'other' },
      });
      expect(await statusOf(tx, own)).toBe('closed');
    });
  });

  it('자기 메뉴로만 올리고, 자기 매물을 다른 디자이너나 정하지 않음 메뉴로 바꿀 수 없다', async () => {
    await withRollback(async (tx) => {
      const { shop, mine, jisuMenuId, minhoMenuId, addJisu } = await shopOfTwo(tx);
      const own = await addJisu('10:00', '11:00');

      for (const menuId of [minhoMenuId, shop.menuId]) {
        const other = input(menuId, '17:00');
        expect(await validateSlotDraft(tx, mine, other, now)).toMatchObject(MENU_NOT_FOUND);
        expect(await createSlotInDb(tx, mine, shop.createdBy, other, now)).toMatchObject(
          MENU_NOT_FOUND,
        );
        const edit = await editOf(tx, own, other);
        expect(await updateSlotInDb(tx, mine, own, edit, now)).toMatchObject(MENU_NOT_FOUND);
      }

      const created = await createSlotInDb(
        tx,
        mine,
        shop.createdBy,
        input(jisuMenuId, '17:00'),
        now,
      );
      expect(created.ok).toBe(true);
      if (!created.ok) return;
      const [row] = await tx.select().from(slots).where(eq(slots.id, created.data.slotId));
      expect(row).toMatchObject({ designerId: mine.designerId, designerName: '지수' });
    });
  });

  it('취소된 매물은 자기 것만 다시 올린다', async () => {
    await withRollback(async (tx) => {
      const { shop, mine, addJisu, addMinho, addUnassigned } = await shopOfTwo(tx);
      const cancelled = { status: 'cancelled' } as const;
      const own = await addJisu('10:00', '11:00', cancelled);
      const others = [
        await addMinho('12:00', '13:00', cancelled),
        await addUnassigned('14:00', '15:00', cancelled),
      ];

      for (const slotId of others) {
        expect(await selectSlotForRelist(tx, mine, slotId)).toBeNull();
        expect(await relistSlotInDb(tx, mine, shop.createdBy, slotId, now)).toMatchObject(
          NOT_FOUND,
        );
      }
      expect((await relistSlotInDb(tx, mine, shop.createdBy, own, now)).ok).toBe(true);
    });
  });

  it('등록 화면의 메뉴와 자주 쓰는 구성에 자기 것만 보인다', async () => {
    await withRollback(async (tx) => {
      const { mine, manager, jisuMenuId, minhoMenuId, shop, addJisu, addMinho } =
        await shopOfTwo(tx);
      await addJisu('10:00', '11:00');
      await addMinho('12:00', '13:00');

      const menuIds = async (scope: typeof mine | typeof manager) =>
        (await selectSlotFormData(tx, scope, now))?.menus.map((menu) => menu.id).sort();
      const presetIds = async (scope: typeof mine | typeof manager) =>
        (await selectSlotPresetRows(tx, scope)).map((row) => row.menuId).sort();

      expect(await menuIds(mine)).toEqual([jisuMenuId]);
      expect(await presetIds(mine)).toEqual([jisuMenuId]);
      expect(await menuIds(manager)).toEqual([shop.menuId, jisuMenuId, minhoMenuId].sort());
      expect(await presetIds(manager)).toEqual([jisuMenuId, minhoMenuId].sort());
    });
  });

  it('매니저는 어느 디자이너의 매물이든, 정하지 않음 매물도 다룬다', async () => {
    await withRollback(async (tx) => {
      const { shop, manager, minhoMenuId, addMinho, addUnassigned } = await shopOfTwo(tx);
      for (const slotId of [
        await addMinho('12:00', '13:00'),
        await addUnassigned('14:00', '15:00'),
      ]) {
        expect((await closeSlotInDb(tx, manager, slotId, 'other', now)).ok).toBe(true);
      }
      for (const menuId of [minhoMenuId, shop.menuId]) {
        const hm = menuId === minhoMenuId ? '17:00' : '18:00';
        const created = await createSlotInDb(tx, manager, shop.createdBy, input(menuId, hm), now);
        expect(created.ok).toBe(true);
      }
    });
  });
});
