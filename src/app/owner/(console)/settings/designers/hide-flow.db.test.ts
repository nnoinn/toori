// 디자이너를 숨긴 뒤 그 디자이너의 매물을 다시 올릴 길이 막히는지 서버 함수로 이어서 본다(S-414, DESIGNER-03, 실제 DB).
// 로그인·요청 시각은 tests/flows/fakes의 가짜를 쓰고, 이 샵 디자이너는 사진이 없어서 Storage를 부르지 않는다

import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, expect, it, vi } from 'vitest';

import { menus, slots } from '@/db/schema';

import { createTestShop, designerNamed, testSlot } from '../../../../../../tests/db/fixtures';
import { closeTestDb, describeDb, withRollback } from '../../../../../../tests/db/test-db';
import { flow, resetFlow, signIn } from '../../../../../../tests/flows/fakes';
import { relistSlot } from '../../slots/actions';
import { setMenuHidden } from '../menu/actions';
import { hideDesigner, showDesigner } from './actions';

vi.mock('@/db', async () => (await import('../../../../../../tests/flows/fakes')).fakeDb);
vi.mock(
  '@/lib/request-time',
  async () => (await import('../../../../../../tests/flows/fakes')).fakeRequestTime,
);
vi.mock(
  '@/server/supabase/server',
  async () => (await import('../../../../../../tests/flows/fakes')).fakeSupabase,
);
vi.mock(
  'next/headers',
  async () => (await import('../../../../../../tests/flows/fakes')).fakeNextHeaders,
);
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  ...(await import('../../../../../../tests/flows/fakes')).fakeNextServer,
}));
vi.mock('next/cache', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/cache')>()),
  refresh: () => {},
}));

const NOW = new Date('2026-11-01T11:00:00+09:00');

describeDb('숨긴 디자이너의 매물 다시 올리기 (S-414, 실제 DB)', () => {
  beforeEach(() => {
    resetFlow();
  });
  afterAll(closeTestDb);

  it('숨긴 디자이너의 메뉴는 다시 켤 수 없고 재등록도 막히며, 디자이너를 다시 보이게 하면 켤 수 있다', async () => {
    await withRollback(async (tx) => {
      flow.db = tx;
      flow.now = NOW;
      const shop = await createTestShop(tx, { status: 'approved' });
      const minji = await designerNamed(tx, shop.shopId, '민지');
      const designerId = minji.designerId!;
      await tx.update(menus).set(minji).where(eq(menus.id, shop.menuId));
      const [cancelled] = await tx
        .insert(slots)
        .values(testSlot(shop, '15:00', '16:00', { status: 'cancelled', ...minji }))
        .returning({ id: slots.id });
      const menuHidden = async () => {
        const [row] = await tx
          .select({ hiddenAt: menus.hiddenAt })
          .from(menus)
          .where(eq(menus.id, shop.menuId));
        return row.hiddenAt !== null;
      };
      signIn(shop.createdBy, 'owner');

      expect(await hideDesigner(shop.shopId, designerId, 'close')).toMatchObject({
        ok: true,
        data: { menus: 1 },
      });
      expect(await setMenuHidden(shop.shopId, shop.menuId, false)).toMatchObject({
        ok: false,
        error: { code: 'DESIGNER_HIDDEN' },
      });
      expect(await menuHidden()).toBe(true);
      expect(await relistSlot(shop.shopId, cancelled.id)).toMatchObject({
        ok: false,
        error: { code: 'MENU_NOT_FOUND' },
      });

      expect(await showDesigner(shop.shopId, designerId)).toEqual({ ok: true, data: null });
      // 메뉴는 저절로 켜지지 않고 원장님이 켠다
      expect(await menuHidden()).toBe(true);
      expect(await setMenuHidden(shop.shopId, shop.menuId, false)).toEqual({
        ok: true,
        data: null,
      });
      expect(await menuHidden()).toBe(false);
    });
  });
});
