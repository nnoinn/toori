// 재등록 안내를 받은 여러 사람(디자이너·원장님·매니저)이 거의 동시에 [예]를 누를 때를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다(MEMBER-17, S-415).
// 연결이 둘 이상이고 데이터가 저장(커밋)돼 있어야 해서 연결을 따로 열고, 만든 데이터를 끝에 지운다.
// 다른 테스트와 섞이지 않게 샵을 다른 테스트(안산)에서 멀리(부산) 둔다.

import { eq, inArray, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import { authUsers } from 'drizzle-orm/supabase';
import postgres from 'postgres';
import { afterAll, beforeAll, expect, it } from 'vitest';

import * as schema from '@/db/schema';
import { menus, owners, profiles, shops, slots } from '@/db/schema';

import {
  createTestShop,
  createTestUser,
  testSlot,
  type TestShop,
} from '../../../../../tests/db/fixtures';
import { assertLocalTestDb, describeDb } from '../../../../../tests/db/test-db';
import { relistSlotInDb } from './relist-store';

// 매물 날짜(2026-11-01) 전날 낮. 11/01 전체가 48시간 안이라 바로 게시중이 된다
const NOW = new Date('2026-10-31T12:00:00+09:00');
/** 동시에 누르기를 되풀이하는 시간들. 새 매물이 남아 있어서 매번 다른 시간을 쓴다 */
const HOURS = [
  ['09:00', '10:00'],
  ['10:00', '11:00'],
  ['11:00', '12:00'],
  ['12:00', '13:00'],
  ['13:00', '14:00'],
] as const;
const ALREADY = {
  ok: false,
  error: { code: 'ALREADY_RELISTED', message: '이미 다시 올렸어요' },
};

function connect() {
  const url = process.env.TEST_DATABASE_URL!;
  assertLocalTestDb(url);
  // 잠금을 끝없이 기다리면 3초 뒤 실패시킨다(테스트가 멈추지 않게)
  const client = postgres(url, {
    max: 4,
    onnotice: () => {},
    connection: { lock_timeout: 3000 },
  });
  return drizzle(client, { schema, casing: 'snake_case' });
}

describeDb('여러 사람이 재등록 [예]를 누를 때 (실제 DB, 연결 여러 개)', () => {
  let db: ReturnType<typeof connect>;
  let shop: TestShop;
  /** 안내를 같이 받은 다른 사람(매니저) */
  let managerId: string;

  beforeAll(async () => {
    db = connect();
    [shop, managerId] = await db.transaction(async (tx) => [
      await createTestShop(tx, {
        status: 'approved',
        name: '[동시 테스트] 재등록 샵',
        location: { lng: 129.0403, lat: 35.1151 },
        sido: '부산',
        sigungu: '동시테스트구',
      }),
      await createTestUser(tx),
    ]);
  });

  afterAll(async () => {
    if (!db) return;
    if (shop) {
      await db.transaction(async (tx) => {
        const userIds = [shop.createdBy, managerId];
        await tx.delete(slots).where(eq(slots.shopId, shop.shopId));
        await tx.delete(menus).where(eq(menus.shopId, shop.shopId));
        await tx.delete(shops).where(eq(shops.id, shop.shopId));
        await tx.delete(owners).where(inArray(owners.userId, userIds));
        await tx.delete(profiles).where(inArray(profiles.id, userIds));
        await tx.delete(authUsers).where(inArray(authUsers.id, userIds));
      });
    }
    await db.$client.end();
  });

  /** 손님이 취소한 매물 */
  async function addCancelled(start: string, end: string) {
    const [row] = await db
      .insert(slots)
      .values(testSlot(shop, start, end, { status: 'cancelled' }))
      .returning({ id: slots.id });
    return row.id;
  }

  /** 그 매물로 재등록한 새 매물 */
  const relistedOf = (slotId: string) =>
    db
      .select({ id: slots.id, status: slots.status, createdBy: slots.createdBy })
      .from(slots)
      .where(eq(slots.relistedFromSlotId, slotId));

  /** 다른 연결이 이 연결(pid)의 잠금을 기다리기 시작할 때까지 */
  async function waitUntilBlockedBy(pid: number) {
    for (let i = 0; i < 100; i++) {
      const [row] = await db.execute<{ blocked: boolean }>(
        sql`select exists (select 1 from pg_stat_activity where ${pid}::int = any(pg_blocking_pids(pid))) as blocked`,
      );
      if (row.blocked) return;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error('나중에 누른 사람이 먼저 누른 사람을 기다리지 않았어요');
  }

  it('두 사람이 동시에 눌러도 새 매물은 하나만 올라가고, 나중에 누른 사람에게는 "이미 다시 올렸어요"가 간다', async () => {
    for (const [start, end] of HOURS) {
      const original = await addCancelled(start, end);
      const people = [shop.createdBy, managerId];
      const results = await Promise.all(
        people.map((userId) => relistSlotInDb(db, shop.shopId, userId, original, NOW)),
      );

      const first = results.findIndex((result) => result.ok);
      expect(results.filter((result) => result.ok)).toHaveLength(1);
      expect(results[1 - first]).toEqual(ALREADY);
      expect(await relistedOf(original)).toEqual([
        { id: expect.any(String), status: 'published', createdBy: people[first] },
      ]);
    }
  });

  it('먼저 올린 새 매물이 바로 마감돼도, 기다리던 사람이 하나를 더 올리지 않는다', async () => {
    const original = await addCancelled('15:00', '16:00');
    let second: ReturnType<typeof relistSlotInDb> | undefined;

    // 원장님이 재등록하고 저장이 끝나기 전에 매니저가 누른다
    await db.transaction(async (tx) => {
      const [{ pid }] = await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
      const first = await relistSlotInDb(tx, shop.shopId, shop.createdBy, original, NOW);
      if (!first.ok) throw new Error(first.error.code);

      second = relistSlotInDb(db, shop.shopId, managerId, original, NOW);
      await waitUntilBlockedBy(pid);
      // 새 매물이 마감되면 같은 서비스·같은 시각 제약(slots_same_menu_start_unique)은 두 번째를 막지 못한다
      await tx
        .update(slots)
        .set({ status: 'closed', closeReason: 'mistake', closedAt: NOW })
        .where(eq(slots.id, first.data.slotId));
    });

    expect(await second).toEqual(ALREADY);
    expect(await relistedOf(original)).toEqual([
      { id: expect.any(String), status: 'closed', createdBy: shop.createdBy },
    ]);
  });
});
