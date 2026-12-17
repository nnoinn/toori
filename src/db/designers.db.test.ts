// 디자이너 목록 ①(S-414, 마이그레이션 0035, #793)을 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// - 디자이너 이름·직급·소개는 앞뒤 공백 없이 1자 이상, 정책 값(DESIGNER_NAME_MAX·TITLE_MAX·INTRO_MAX)까지다(DESIGNER-01의 DB 몫)
// - 한 샵에서 숨기지 않은 디자이너끼리 이름이 겹치지 않는다. 숨긴 디자이너·다른 샵과는 겹쳐도 된다
// - 메뉴·매물은 같은 샵 디자이너만 가리킨다. 시간대 서비스·부분 마감은 있는 디자이너만 가리킨다(같은 샵인지는 저장 함수가 본다)
// 지금 데이터 옮기기는 designer-judge-migration.db.test.ts, 같은 시간 묶음(트리거)은 slot-windows.db.test.ts에서 본다

import { randomUUID } from 'node:crypto';

import { and, eq, isNotNull } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import {
  designers,
  menus,
  slots,
  slotWindowBlocks,
  slotWindowMenus,
  slotWindows,
} from '@/db/schema';
import { DESIGNER_INTRO_MAX, DESIGNER_NAME_MAX, DESIGNER_TITLE_MAX } from '@/server/policy';

import { createTestShop, type TestShop, testSlot } from '../../tests/db/fixtures';
import {
  closeTestDb,
  describeDb,
  type TestTx,
  violatedConstraint,
  withRollback,
} from '../../tests/db/test-db';

const at = (hm: string) => new Date(`2026-11-01T${hm}:00+09:00`);

/** 디자이너 한 명 넣기. 바꿀 값은 extra로 넘긴다 */
function addDesigner(
  t: TestTx,
  shopId: string,
  name: string,
  extra: Partial<typeof designers.$inferInsert> = {},
) {
  return t
    .insert(designers)
    .values({ shopId, name, sortOrder: 0, ...extra })
    .returning({ id: designers.id });
}

/** 14~17시 게시중 시간대 하나 */
async function addWindow(tx: TestTx, shop: TestShop) {
  const [window] = await tx
    .insert(slotWindows)
    .values({
      shopId: shop.shopId,
      startAt: at('14:00'),
      endAt: at('17:00'),
      publishAt: new Date('2026-10-30T10:00:00+09:00'),
      status: 'published',
      createdBy: shop.createdBy,
    })
    .returning({ id: slotWindows.id });
  return window.id;
}

describeDb('디자이너 목록 ① (실제 DB)', () => {
  afterAll(closeTestDb);

  it('디자이너 이름·직급·소개는 앞뒤 공백 없이 1자 이상, 정책 값 길이까지다', async () => {
    await withRollback(async (tx) => {
      const { shopId } = await createTestShop(tx);
      const name = (value: string) => (t: TestTx) => addDesigner(t, shopId, value);
      const title = (value: string) => (t: TestTx) =>
        addDesigner(t, shopId, `직급${value.length}`, { title: value });
      const intro = (value: string) => (t: TestTx) =>
        addDesigner(t, shopId, `소개${value.length}`, { intro: value });

      for (const bad of ['', ' 지수', '지수 ', '가'.repeat(DESIGNER_NAME_MAX + 1)]) {
        expect(await violatedConstraint(tx, name(bad)), bad).toBe('designers_name_check');
      }
      for (const bad of ['', ' 실장', '실장 ', '가'.repeat(DESIGNER_TITLE_MAX + 1)]) {
        expect(await violatedConstraint(tx, title(bad)), bad).toBe('designers_title_check');
      }
      for (const bad of ['', ' 소개', '소개 ', '가'.repeat(DESIGNER_INTRO_MAX + 1)]) {
        expect(await violatedConstraint(tx, intro(bad)), bad.slice(0, 5)).toBe(
          'designers_intro_check',
        );
      }

      // 한도 그대로는 된다(한글도 한 글자로 센다). 직급·소개는 비워도 된다
      expect(await violatedConstraint(tx, name('가'.repeat(DESIGNER_NAME_MAX)))).toBeUndefined();
      expect(await violatedConstraint(tx, title('가'.repeat(DESIGNER_TITLE_MAX)))).toBeUndefined();
      expect(await violatedConstraint(tx, intro('가'.repeat(DESIGNER_INTRO_MAX)))).toBeUndefined();
      expect(await violatedConstraint(tx, name('지수 실장'))).toBeUndefined();
    });
  });

  it('한 샵에서 숨기지 않은 디자이너끼리 이름이 겹치지 않고, 숨긴 디자이너·다른 샵과는 겹쳐도 된다', async () => {
    await withRollback(async (tx) => {
      const shopA = await createTestShop(tx);
      const shopB = await createTestShop(tx);
      await addDesigner(tx, shopA.shopId, '지수');

      expect(await violatedConstraint(tx, (t) => addDesigner(t, shopA.shopId, '지수'))).toBe(
        'designers_shop_id_name_visible_unique',
      );
      expect(
        await violatedConstraint(tx, (t) =>
          addDesigner(t, shopA.shopId, '지수', { hiddenAt: new Date() }),
        ),
      ).toBeUndefined();
      expect(
        await violatedConstraint(tx, (t) => addDesigner(t, shopB.shopId, '지수')),
      ).toBeUndefined();

      // 숨긴 디자이너를 다시 보이게 하면 같은 이름의 보이는 디자이너와 겹쳐서 막힌다
      expect(
        await violatedConstraint(tx, (t) =>
          t
            .update(designers)
            .set({ hiddenAt: null })
            .where(and(eq(designers.shopId, shopA.shopId), isNotNull(designers.hiddenAt))),
        ),
      ).toBe('designers_shop_id_name_visible_unique');
    });
  });

  it('메뉴·매물은 같은 샵 디자이너만, 시간대 서비스·부분 마감은 있는 디자이너만 가리킨다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const other = await createTestShop(tx, { status: 'approved' });
      const [mine] = await addDesigner(tx, shop.shopId, '지수');
      const [theirs] = await addDesigner(tx, other.shopId, '지수');
      const windowId = await addWindow(tx, shop);
      const missing = randomUUID();

      const setMenu = (designerId: string) => (t: TestTx) =>
        t.update(menus).set({ designerName: '지수', designerId }).where(eq(menus.id, shop.menuId));
      const addSlot = (designerId: string, start: string, end: string) => (t: TestTx) =>
        t.insert(slots).values(testSlot(shop, start, end, { designerName: '지수', designerId }));

      expect(await violatedConstraint(tx, setMenu(theirs.id))).toBe('menus_shop_designer_fk');
      expect(await violatedConstraint(tx, addSlot(theirs.id, '10:00', '11:00'))).toBe(
        'slots_shop_designer_fk',
      );
      expect(
        await violatedConstraint(tx, (t) =>
          t.insert(slotWindowMenus).values({
            windowId,
            menuId: shop.menuId,
            serviceType: 'cut',
            menuName: '커트',
            listPrice: 20_000,
            durationMinutes: 60,
            discountRate: 30,
            salePrice: 14_000,
            designerName: '지수',
            designerId: missing,
          }),
        ),
      ).toBe('slot_window_menus_designer_id_designers_id_fk');
      expect(
        await violatedConstraint(tx, (t) =>
          t.insert(slotWindowBlocks).values({
            windowId,
            designerName: '지수',
            designerId: missing,
            startAt: at('14:00'),
            endAt: at('15:00'),
            createdBy: shop.createdBy,
          }),
        ),
      ).toBe('slot_window_blocks_designer_id_designers_id_fk');

      // 같은 샵 디자이너는 된다
      expect(await violatedConstraint(tx, setMenu(mine.id))).toBeUndefined();
      expect(await violatedConstraint(tx, addSlot(mine.id, '10:00', '11:00'))).toBeUndefined();
    });
  });
});
