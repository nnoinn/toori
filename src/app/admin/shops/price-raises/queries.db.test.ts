// 정가 확인 목록(A-113)을 쪽으로 나눠 읽는 것을 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다(#1010).
// 의심 매물을 고르는 규칙은 src/server/admin/price-raises-store.db.test.ts에서 본다. 테스트 DB에는 다른 메뉴도 있어서 만든 메뉴만 골라 본다.

import { afterAll, expect, it } from 'vitest';

import { adminActions, menuPriceChanges, menus, slots } from '@/db/schema';

import { createTestShop, createTestUser, testSlot } from '../../../../../tests/db/fixtures';
import { closeTestDb, describeDb, withRollback } from '../../../../../tests/db/test-db';
import { ADMIN_PAGE_SIZE } from '../../lookup';
import { selectPriceRaisePage } from './queries';

const NOW = new Date('2026-12-22T05:00:00Z');
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000);

describeDb('정가 확인 목록 쪽 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('20건씩 쪽으로 나눠 끝까지 준다. 올린 때가 모두 같아도 겹치거나 빠지지 않고, 확인한 것은 뒤로 가며, 두 전체 수는 모든 쪽을 센다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const count = 2 * ADMIN_PAGE_SIZE + 1;
      const made = await tx
        .insert(menus)
        .values(
          Array.from({ length: count }, (_, i) => ({
            shopId: shop.shopId,
            serviceType: 'cut',
            name: `쪽 메뉴 ${i}`,
            listPrice: 40000,
            durationMinutes: 60,
            sortOrder: i + 1,
          })),
        )
        .returning({ id: menus.id });
      const ids = made.map((menu) => menu.id).toSorted();
      await tx.insert(menuPriceChanges).values(
        ids.map((menuId) => ({
          menuId,
          previousListPrice: 30000,
          listPrice: 40000,
          createdAt: daysAgo(3),
        })),
      );
      await tx.insert(slots).values(
        ids.map((menuId) =>
          testSlot({ ...shop, menuId }, '10:00', '11:00', {
            listPrice: 40000,
            salePrice: 28000,
            createdAt: daysAgo(2),
            updatedAt: daysAgo(2),
          }),
        ),
      );
      const [checked, ...unchecked] = ids;
      await tx.insert(adminActions).values({
        adminId: await createTestUser(tx),
        action: 'menu.price_raise_check',
        targetType: 'menu',
        targetId: checked,
        createdAt: daysAgo(1),
      });

      const pages = [await selectPriceRaisePage(tx, NOW)];
      while (pages.length < pages[0].pageCount) {
        pages.push(await selectPriceRaisePage(tx, NOW, pages.length + 1));
      }
      const rows = pages.flatMap((page) => page.rows);
      const mine = rows.map((row) => row.menuId).filter((id) => ids.includes(id));
      expect(mine).toEqual([...unchecked, checked]);

      const { total, pageCount } = pages[0];
      expect(pageCount).toBe(Math.ceil(total / ADMIN_PAGE_SIZE));
      expect(total).toBe(rows.length);
      expect(pages[1]).toMatchObject({
        total,
        unchecked: rows.filter((row) => row.needsCheck).length,
        page: 2,
        pageCount,
      });
      expect(pages[1].rows).toHaveLength(ADMIN_PAGE_SIZE);
      // 없는 쪽을 달라고 하면 마지막 쪽이다
      expect(await selectPriceRaisePage(tx, NOW, pageCount + 1)).toEqual(pages.at(-1));
    });
  });
});
