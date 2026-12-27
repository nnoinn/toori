// 두 사람(원장님과 매니저 등)이 메뉴를 거의 동시에 저장할 때를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다(SLOT-19, MENU-09).
// 연결이 둘 이상이고 데이터가 저장(커밋)돼 있어야 해서, 따로 둔 DB(connectCommittedDb)에 저장하고 끝에 지운다.

import { eq, sql } from 'drizzle-orm';
import { authUsers } from 'drizzle-orm/supabase';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { menus, owners, profiles, shops } from '@/db/schema';

import { createTestShop, type TestShop } from '../../../../../../tests/db/fixtures';
import {
  type CommittedDb,
  connectCommittedDb,
  describeDb,
} from '../../../../../../tests/db/test-db';
import type { MenuValues } from './menu';
import { openedMenu } from './menu-edit';
import { editMenu, insertMenus, saveMenuOrder, selectMenus } from './menu-store';

const MENU: MenuValues = {
  serviceType: 'perm',
  name: '디지털 펌',
  listPrice: 80000,
  durationMinutes: 150,
  description: null,
  designer: { kind: 'none' },
  extraOptions: [],
};

describeDb('두 사람이 메뉴를 거의 동시에 저장할 때 (실제 DB, 연결 여러 개)', () => {
  let db: CommittedDb;
  let shop: TestShop;

  beforeAll(async () => {
    // 잠금을 끝없이 기다리면 3초 뒤 실패시킨다(테스트가 멈추지 않게)
    db = connectCommittedDb({ lock_timeout: 3000 });
    shop = await db.transaction((tx) =>
      createTestShop(tx, {
        status: 'approved',
        name: '[동시 테스트] 메뉴 수정 샵',
        location: { lng: 129.0403, lat: 35.1151 },
        sido: '부산',
        sigungu: '동시테스트구',
      }),
    );
  });

  afterAll(async () => {
    if (!db) return;
    if (shop) {
      await db.transaction(async (tx) => {
        await tx.delete(menus).where(eq(menus.shopId, shop.shopId));
        await tx.delete(shops).where(eq(shops.id, shop.shopId));
        await tx.delete(owners).where(eq(owners.userId, shop.createdBy));
        await tx.delete(profiles).where(eq(profiles.id, shop.createdBy));
        await tx.delete(authUsers).where(eq(authUsers.id, shop.createdBy));
      });
    }
    await db.$client.end();
  });

  async function addMenus(count: number): Promise<string[]> {
    const added = await db.transaction((tx) =>
      insertMenus(
        tx,
        shop.shopId,
        Array.from({ length: count }, (_, index) => ({ ...MENU, name: `펌 ${index}` })),
      ),
    );
    if (!added.ok) throw new Error(added.code);
    return added.ids;
  }

  /** 다른 연결이 이 연결(pid)의 잠금을 기다리기 시작할 때까지 */
  async function waitUntilBlockedBy(pid: number) {
    for (let i = 0; i < 100; i++) {
      const [row] = await db.execute<{ blocked: boolean }>(
        sql`select exists (select 1 from pg_stat_activity where ${pid}::int = any(pg_blocking_pids(pid))) as blocked`,
      );
      if (row.blocked) return;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error('나중에 저장한 사람이 먼저 저장한 사람을 기다리지 않았어요');
  }

  it('먼저 저장한 것이 끝나기 전에 저장한 사람도 막히고, 먼저 바꾼 소요 시간이 남는다', async () => {
    const [menuId] = await addMenus(1);
    const read = async () =>
      openedMenu((await selectMenus(db, shop.shopId)).find((menu) => menu.id === menuId)!);
    const opened = await read();
    const saving = { ...MENU, name: opened.name };
    let second: ReturnType<typeof editMenu> | undefined;

    // 한 사람이 소요 시간을 바꾸고 저장이 끝나기 전에, 다른 사람이 정가만 바꿔 저장한다.
    // 정가를 바꿔 저장하면 정가 변경 기록이 남아 끝에 메뉴를 지울 수 없어서, 저장되는 쪽은 소요 시간을 바꾼다
    await db.transaction(async (tx) => {
      const [{ pid }] = await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
      const first = await editMenu(
        tx,
        shop.shopId,
        menuId,
        { ...saving, durationMinutes: 180 },
        opened,
      );
      if (!first.ok) throw new Error(first.code);
      second = db.transaction((other) =>
        editMenu(other, shop.shopId, menuId, { ...saving, listPrice: 95000 }, opened),
      );
      await waitUntilBlockedBy(pid);
    });

    expect(await second).toEqual({ ok: false, code: 'EDITED_BY_OTHER' });
    expect(await read()).toEqual({ ...opened, durationMinutes: 180 });
  });

  it('두 사람이 서로 다른 메뉴 순서를 동시에 저장해도 둘 다 실패하지 않고, 나중에 저장한 순서가 통째로 남는다', async () => {
    await addMenus(12);
    const ids = (await selectMenus(db, shop.shopId)).map((menu) => menu.id);
    const reversed = [...ids].reverse();
    const save = (order: string[]) => db.transaction((tx) => saveMenuOrder(tx, shop.shopId, order));

    // 순서를 거꾸로 저장하면 줄을 고치는 순서도 서로 반대다. 잠그지 않으면 서로 기다리다 한쪽이 실패한다(교착)
    for (let round = 0; round < 15; round++) {
      expect(await Promise.all([save(ids), save(reversed)])).toEqual([true, true]);
      const saved = (await selectMenus(db, shop.shopId)).map((menu) => menu.id);
      expect([ids, reversed]).toContainEqual(saved);
    }
  });
});
