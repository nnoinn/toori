// 두 사람(원장님과 매니저 등)이 같은 매물을 거의 동시에 마감할 때를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다(#1034 94번, SLOT-26).
// 연결이 둘 이상이고 데이터가 저장(커밋)돼 있어야 해서, 따로 둔 DB(connectCommittedDb)에 저장하고 끝에 지운다.

import { eq, sql } from 'drizzle-orm';
import { authUsers } from 'drizzle-orm/supabase';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { menus, owners, profiles, shops, slots } from '@/db/schema';

import {
  createTestShop,
  ownerScope,
  testSlot,
  type TestShop,
} from '../../../../../tests/db/fixtures';
import { type CommittedDb, connectCommittedDb, describeDb } from '../../../../../tests/db/test-db';
import { SLOT_EDIT_MESSAGES } from './slot-edit';
import { closeSlotInDb } from './slot-edit-store';

// 매물 날짜(2026-11-01) 전날 낮
const FIRST_AT = new Date('2026-10-31T12:00:00+09:00');
const SECOND_AT = new Date('2026-10-31T12:00:01+09:00');

describeDb('두 사람이 같은 매물을 거의 동시에 마감할 때 (실제 DB, 연결 여러 개)', () => {
  let db: CommittedDb;
  let shop: TestShop;

  beforeAll(async () => {
    // 잠금을 끝없이 기다리면 3초 뒤 실패시킨다(테스트가 멈추지 않게)
    db = connectCommittedDb({ lock_timeout: 3000 });
    shop = await db.transaction((tx) =>
      createTestShop(tx, {
        status: 'approved',
        name: '[동시 테스트] 매물 마감 샵',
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
        await tx.delete(slots).where(eq(slots.shopId, shop.shopId));
        await tx.delete(menus).where(eq(menus.shopId, shop.shopId));
        await tx.delete(shops).where(eq(shops.id, shop.shopId));
        await tx.delete(owners).where(eq(owners.userId, shop.createdBy));
        await tx.delete(profiles).where(eq(profiles.id, shop.createdBy));
        await tx.delete(authUsers).where(eq(authUsers.id, shop.createdBy));
      });
    }
    await db.$client.end();
  });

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

  it('먼저 누른 것이 끝나기 전에 누른 사람은 막히고, 먼저 고른 사유와 시각이 남는다', async () => {
    const [slot] = await db
      .insert(slots)
      .values(testSlot(shop, '10:00', '11:00'))
      .returning();
    const scope = ownerScope(shop.shopId);
    let second: ReturnType<typeof closeSlotInDb> | undefined;

    await db.transaction(async (tx) => {
      const [{ pid }] = await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
      const first = await closeSlotInDb(tx, scope, slot.id, 'mistake', FIRST_AT);
      expect(first).toEqual({ ok: true, data: { reason: 'mistake' } });
      second = closeSlotInDb(db, scope, slot.id, 'other_channel', SECOND_AT);
      await waitUntilBlockedBy(pid);
    });

    expect(await second).toEqual({
      ok: false,
      error: { code: 'SLOT_CLOSED', message: SLOT_EDIT_MESSAGES.SLOT_CLOSED },
    });
    const [saved] = await db.select().from(slots).where(eq(slots.id, slot.id));
    expect(saved).toMatchObject({ status: 'closed', closeReason: 'mistake', closedAt: FIRST_AT });
  });
});
