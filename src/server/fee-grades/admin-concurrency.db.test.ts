// 같은 샵의 수수료 등급을 두 운영자가 같이 바꾸거나, 바꾸는 동안 파트너를 저절로 주는 작업이 돌 때(A-118, OPS-57)를
// 실제 DB(TEST_DATABASE_URL이 있을 때만)와 연결 여러 개로 확인한다. 모두 샵 줄을 먼저 잠가서 늦은 쪽은 앞쪽이 바꾼 등급을 본다.
// 데이터가 저장(커밋)돼 있어야 해서, 따로 둔 DB(connectCommittedDb)에 저장하고 끝에 지운다.

import { eq, sql } from 'drizzle-orm';
import { authUsers } from 'drizzle-orm/supabase';
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { getDb } from '@/db';
import { adminActions, menus, owners, profiles, shopFeeGrades, shops, slots } from '@/db/schema';
import { lockShopRow } from '@/server/slots/same-time';

import { createTestShop, createTestUser, testSlot } from '../../../tests/db/fixtures';
import { type CommittedDb, connectCommittedDb, describeDb } from '../../../tests/db/test-db';
import { changeFeeGradeInTx, type FeeGradeTarget } from './admin-store';
import { grantDuePartners } from './partner-store';

// 시각은 정하지 않는다. 실제처럼 샵 줄을 잠근 뒤의 DB 시각을 쓴다
const LONG: FeeGradeTarget = { grade: 'excellent', endsAt: new Date('2099-01-01T00:00:00+09:00') };

describeDb('수수료 등급을 같이 바꿀 때 (실제 DB, 연결 여러 개)', () => {
  let db: CommittedDb;
  let made: { shopId: string; adminId: string; ownerUserId: string };

  beforeEach(async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    db ??= connectCommittedDb({ lock_timeout: 5000 });
    made = await db.transaction(async (tx) => {
      const shop = await createTestShop(tx, {
        status: 'approved',
        name: '[동시 테스트] 등급 바꾸기 샵',
        location: { lng: 129.0756, lat: 35.1796 },
        sido: '부산',
        sigungu: '동시테스트구',
      });
      const adminId = await createTestUser(tx);
      await tx.insert(slots).values(testSlot(shop, '10:00', '11:00'));
      return { shopId: shop.shopId, adminId, ownerUserId: shop.createdBy };
    });
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await db.transaction(async (tx) => {
      await tx.delete(slots).where(eq(slots.shopId, made.shopId));
      await tx.delete(menus).where(eq(menus.shopId, made.shopId));
      // 등급 기록은 샵을 지울 때 같이 지워진다. 운영자 작업 기록은 지울 수 없어서 운영자 계정과 함께 남긴다
      await tx.delete(shops).where(eq(shops.id, made.shopId));
      await tx.delete(owners).where(eq(owners.userId, made.ownerUserId));
      await tx.delete(profiles).where(eq(profiles.id, made.ownerUserId));
      await tx.delete(authUsers).where(eq(authUsers.id, made.ownerUserId));
    });
  });

  afterAll(() => db?.$client.end());

  type Tx = Parameters<Parameters<ReturnType<typeof getDb>['transaction']>[0]>[0];
  const changeIn = (tx: Tx, target: FeeGradeTarget, reason: string) =>
    changeFeeGradeInTx(tx, {
      shopId: made.shopId,
      seenGradeId: null,
      target,
      reason,
      adminId: made.adminId,
    });
  const change = (target: FeeGradeTarget, reason: string) =>
    (db as unknown as ReturnType<typeof getDb>).transaction((tx) => changeIn(tx, target, reason));

  /** 어떤 연결이 그 연결(pid)의 잠금을 기다리기 시작할 때까지 기다린다 */
  async function waitUntilBlockedBy(pid: number) {
    for (let tries = 0; tries < 200; tries++) {
      const rows = await db.execute<{ waiting: number }>(
        sql`select count(*)::int as waiting from pg_stat_activity where ${pid}::int = any(pg_blocking_pids(pid))`,
      );
      if (rows[0].waiting > 0) return;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error(`연결 ${pid}를 기다리는 연결이 없어요`);
  }

  const live = async () =>
    (
      await db
        .select({ grade: shopFeeGrades.grade, revokedAt: shopFeeGrades.revokedAt })
        .from(shopFeeGrades)
        .where(eq(shopFeeGrades.shopId, made.shopId))
    ).filter((row) => row.revokedAt === null);

  it('여러 운영자가 같은 화면에서 같이 눌러도 한 명만 저장되고, 나머지는 그 사이 바뀌었다는 답을 받는다', async () => {
    const results = await Promise.all(['가', '나', '다', '라'].map((who) => change(LONG, who)));
    expect(results.map((result) => (result.ok ? 'OK' : result.error.code)).sort()).toEqual([
      'GRADE_CHANGED',
      'GRADE_CHANGED',
      'GRADE_CHANGED',
      'OK',
    ]);
    expect(await live()).toEqual([{ grade: 'excellent', revokedAt: null }]);
    const logs = await db
      .select({ id: adminActions.id })
      .from(adminActions)
      .where(eq(adminActions.targetId, made.shopId));
    expect(logs).toHaveLength(1);
  });

  it('먼저 누른 쪽이 샵을 늦게 잠가도, 그 사이 저장된 등급을 이미 시작한 것으로 보고 저장하지 않는다', async () => {
    let waiting!: ReturnType<typeof change>;
    await db.transaction(async (tx) => {
      const [{ pid }] = await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
      await lockShopRow(tx, made.shopId);
      waiting = change(LONG, '먼저 누름');
      // 실패를 아래에서 받는다. 그전에 실패해도 처리되지 않은 오류로 남지 않게 한다
      waiting.catch(() => {});
      await waitUntilBlockedBy(pid);
      expect((await changeIn(tx as unknown as Tx, LONG, '먼저 저장함')).ok).toBe(true);
    });
    const late = await waiting;
    expect(late.ok ? 'OK' : late.error.code).toBe('GRADE_CHANGED');
    expect(await live()).toHaveLength(1);
  });

  it('파트너를 저절로 주는 작업과 같이 돌아도 끝나면 파트너 하나만 살아 있고, 아무것도 실패하지 않는다', async () => {
    const [changed] = await Promise.all([
      change(LONG, '이벤트'),
      grantDuePartners(db as unknown as ReturnType<typeof getDb>, new Date()),
    ]);
    // 작업이 먼저면 운영자 쪽이 '그 사이 바뀜', 운영자가 먼저면 작업이 우수를 거두고 파트너로 바꾼다
    expect(['OK', 'GRADE_CHANGED']).toContain(changed.ok ? 'OK' : changed.error.code);
    expect(await live()).toEqual([{ grade: 'partner', revokedAt: null }]);
  });
});
