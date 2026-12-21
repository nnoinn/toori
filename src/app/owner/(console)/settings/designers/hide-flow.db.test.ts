// 디자이너를 숨긴 뒤 그 디자이너의 매물을 다시 올릴 길이 막히는지 서버 함수로 이어서 본다(S-414, DESIGNER-03, 실제 DB).
// 매니저도 숨기고 다시 보이게 할 수 있고(계정이 연결된 디자이너는 원장님만) 디자이너 계정은 막히는지도 진짜 역할 확인으로 본다(S-415, MEMBER-09).
// 로그인·요청 시각은 tests/flows/fakes의 가짜를 쓰고, 이 샵 디자이너는 사진이 없어서 Storage를 부르지 않는다

import { and, eq, isNull, sql } from 'drizzle-orm';
import { afterAll, beforeEach, expect, it, vi } from 'vitest';

import { designers, menus, owners, shopMembers, shops, slots } from '@/db/schema';

import {
  createTestShop,
  createTestUser,
  designerNamed,
  testSlot,
} from '../../../../../../tests/db/fixtures';
import {
  closeTestDb,
  describeDb,
  type TestTx,
  withRollback,
} from '../../../../../../tests/db/test-db';
import { flow, resetFlow, signIn } from '../../../../../../tests/flows/fakes';
import { relistSlot } from '../../slots/actions';
import { setMenuHidden } from '../menu/actions';
import { hideDesigner, previewHideDesigner, showDesigner } from './actions';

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

/** 그 샵에 연결된 서브관리자(매니저만이거나 디자이너). 로그인 id와 연결 id를 준다 */
async function addStaff(
  tx: TestTx,
  shopId: string,
  staff: { isManager: boolean; designerId: string | null },
) {
  const [{ ownerId }] = await tx
    .select({ ownerId: shops.ownerId })
    .from(shops)
    .where(eq(shops.id, shopId));
  const userId = await createTestUser(tx);
  const [account] = await tx
    .insert(owners)
    .values({ userId, name: '테스트 서브관리자', phone: '000-0000-0000' })
    .returning({ id: owners.id });
  const [member] = await tx
    .insert(shopMembers)
    .values({ shopId, ownerId: account.id, role: 'staff', invitedBy: ownerId, ...staff })
    .returning({ id: shopMembers.id });
  return { userId, memberId: member.id };
}

/** 디자이너를 숨긴 시각. 보이면 null */
async function hiddenAtOf(tx: TestTx, designerId: string) {
  const [row] = await tx
    .select({ hiddenAt: designers.hiddenAt })
    .from(designers)
    .where(eq(designers.id, designerId));
  return row.hiddenAt;
}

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

  it('매니저도 계정이 없는 디자이너를 숨기고 다시 보이게 한다. 디자이너 계정과 다른 샵 매니저, 매니저를 뺀 계정은 막히고 바뀌지 않는다', async () => {
    await withRollback(async (tx) => {
      flow.db = tx;
      flow.now = NOW;
      const { shopId } = await createTestShop(tx, { status: 'approved' });
      const designerId = (await designerNamed(tx, shopId, '민지')).designerId!;
      const seoyeon = (await designerNamed(tx, shopId, '서연')).designerId!;
      const jiwoo = (await designerNamed(tx, shopId, '지우')).designerId!;
      const manager = await addStaff(tx, shopId, { isManager: true, designerId: jiwoo });
      const designer = await addStaff(tx, shopId, { isManager: false, designerId: seoyeon });
      const otherShop = await createTestShop(tx, { status: 'approved' });
      const outsider = await addStaff(tx, otherShop.shopId, { isManager: true, designerId: null });
      /** 세 함수의 실패 코드. 통과하면 'ok' */
      const callAll = async () => {
        const results = [
          await previewHideDesigner(shopId, designerId),
          await hideDesigner(shopId, designerId, 'close'),
          await showDesigner(shopId, designerId),
        ];
        return results.map((result) => (result.ok ? 'ok' : result.error.code));
      };

      signIn(designer.userId, 'owner');
      expect(await callAll()).toEqual(['MANAGER_ONLY', 'MANAGER_ONLY', 'MANAGER_ONLY']);
      signIn(outsider.userId, 'owner');
      expect(await callAll()).toEqual(['FORBIDDEN', 'FORBIDDEN', 'FORBIDDEN']);
      expect(await hiddenAtOf(tx, designerId)).toBeNull();

      signIn(manager.userId, 'owner');
      expect(await previewHideDesigner(shopId, designerId)).toMatchObject({ ok: true });
      expect(await hideDesigner(shopId, designerId, 'close')).toMatchObject({ ok: true });
      expect(await hiddenAtOf(tx, designerId)).toEqual(NOW);
      expect(await showDesigner(shopId, designerId)).toEqual({ ok: true, data: null });
      expect(await hiddenAtOf(tx, designerId)).toBeNull();

      // 원장님이 매니저를 빼면 바로 다음 요청부터 막힌다
      await tx
        .update(shopMembers)
        .set({ isManager: false })
        .where(eq(shopMembers.id, manager.memberId));
      expect(await callAll()).toEqual(['MANAGER_ONLY', 'MANAGER_ONLY', 'MANAGER_ONLY']);
      expect(await hiddenAtOf(tx, designerId)).toBeNull();
    });
  });

  it('매니저는 계정이 연결된 디자이너(자기 자신 포함)를 숨길 수 없고 연결도 그대로다. 연결이 끝나면 매니저도 숨기고, 원장님은 연결된 채로도 숨긴다', async () => {
    await withRollback(async (tx) => {
      flow.db = tx;
      flow.now = NOW;
      const shop = await createTestShop(tx, { status: 'approved' });
      const { shopId } = shop;
      const minji = (await designerNamed(tx, shopId, '민지')).designerId!;
      const seoyeon = (await designerNamed(tx, shopId, '서연')).designerId!;
      const jiwoo = (await designerNamed(tx, shopId, '지우')).designerId!;
      const manager = await addStaff(tx, shopId, { isManager: true, designerId: seoyeon });
      const connected = await addStaff(tx, shopId, { isManager: false, designerId: minji });
      const left = await addStaff(tx, shopId, { isManager: false, designerId: jiwoo });
      await tx
        .update(shopMembers)
        .set({ endedAt: sql`now()`, endReason: 'left', endedBy: sql`${shopMembers.ownerId}` })
        .where(eq(shopMembers.id, left.memberId));
      const openMembers = async () => {
        const rows = await tx
          .select({ id: shopMembers.id })
          .from(shopMembers)
          .where(
            and(
              eq(shopMembers.shopId, shopId),
              eq(shopMembers.role, 'staff'),
              isNull(shopMembers.endedAt),
            ),
          );
        return rows.map((row) => row.id).sort();
      };

      signIn(manager.userId, 'owner');
      const ownerOnly = {
        ok: false,
        error: { code: 'OWNER_ONLY', message: '원장님만 할 수 있어요' },
      };
      for (const designerId of [minji, seoyeon]) {
        expect(await previewHideDesigner(shopId, designerId)).toEqual(ownerOnly);
        expect(await hideDesigner(shopId, designerId, 'close')).toEqual(ownerOnly);
        expect(await hiddenAtOf(tx, designerId)).toBeNull();
      }
      expect(await openMembers()).toEqual([manager.memberId, connected.memberId].sort());
      // 나간 계정의 디자이너는 연결이 없어서 매니저도 숨긴다
      expect(await previewHideDesigner(shopId, jiwoo)).toMatchObject({ ok: true });
      expect(await hideDesigner(shopId, jiwoo, 'close')).toMatchObject({ ok: true });
      expect(await hiddenAtOf(tx, jiwoo)).toEqual(NOW);

      signIn(shop.createdBy, 'owner');
      expect(await previewHideDesigner(shopId, minji)).toMatchObject({ ok: true });
      expect(await hideDesigner(shopId, minji, 'close')).toMatchObject({ ok: true });
      expect(await hiddenAtOf(tx, minji)).toEqual(NOW);
      expect(await openMembers()).toEqual([manager.memberId]);
    });
  });
});
