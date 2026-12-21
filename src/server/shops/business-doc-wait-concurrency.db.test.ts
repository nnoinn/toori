// 원장님이 새 등록증을 저장하는 중에 운영자가 승인할 때(AIREVIEW-12, #907)를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// 연결이 둘 이상이고 데이터가 저장(커밋)돼 있어야 해서 연결을 따로 열고, 만든 데이터를 끝에 지운다.

import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import { authUsers } from 'drizzle-orm/supabase';
import postgres from 'postgres';
import { afterAll, beforeAll, expect, it } from 'vitest';

import * as schema from '@/db/schema';
import { adminActions, businessDocWaits, menus, owners, profiles, shops } from '@/db/schema';

import { createTestShop } from '../../../tests/db/fixtures';
import { assertLocalTestDb, describeDb } from '../../../tests/db/test-db';
import { recordBusinessDocIntake } from './business-doc-wait-store';
import { reviewShop } from './review-store';

const NOW = new Date('2026-12-21T09:00:00+09:00');
const FIRST = 'users/user-1/first.jpg';
const SECOND = 'users/user-1/second.jpg';

function connect() {
  const url = process.env.TEST_DATABASE_URL!;
  assertLocalTestDb(url);
  return drizzle(postgres(url, { max: 3, onnotice: () => {} }), { schema, casing: 'snake_case' });
}

describeDb('새 등록증 저장과 승인이 겹칠 때 (실제 DB, 연결 여러 개)', () => {
  let db: ReturnType<typeof connect>;
  let shop: { shopId: string; createdBy: string };

  beforeAll(async () => {
    db = connect();
    shop = await db.transaction((tx) =>
      createTestShop(tx, { name: '[동시 테스트] 가리기 대기 샵', businessDocPath: FIRST }),
    );
  });

  afterAll(async () => {
    if (!db) return;
    if (shop) {
      await db.transaction(async (tx) => {
        await tx.delete(adminActions).where(eq(adminActions.targetId, shop.shopId));
        await tx.delete(menus).where(eq(menus.shopId, shop.shopId));
        // 샵을 지우면 대기 줄도 같이 지워진다
        await tx.delete(shops).where(eq(shops.id, shop.shopId));
        await tx.delete(owners).where(eq(owners.userId, shop.createdBy));
        await tx.delete(profiles).where(eq(profiles.id, shop.createdBy));
        await tx.delete(authUsers).where(eq(authUsers.id, shop.createdBy));
      });
    }
    await db.$client.end();
  });

  /** 그 연결이 다른 연결의 잠금을 기다리기 시작할 때까지 */
  async function waitForLockWait(pid: number) {
    for (let i = 0; i < 100; i++) {
      const [row] = await db.execute<{ waiting: boolean }>(
        sql`select cardinality(pg_blocking_pids(${pid})) > 0 as waiting`,
      );
      if (row.waiting) return;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error('승인이 저장을 기다리지 않았어요');
  }

  it('저장이 끝날 때까지 기다렸다가 새 등록증이 가리기 전인 것을 보고 승인하지 않는다', async () => {
    let docSaved!: () => void;
    const docSavedNow = new Promise<void>((resolve) => (docSaved = resolve));
    let finish!: () => void;
    const mayFinish = new Promise<void>((resolve) => (finish = resolve));
    const saving = db.transaction(async (tx) => {
      await tx.update(shops).set({ businessDocPath: SECOND }).where(eq(shops.id, shop.shopId));
      await recordBusinessDocIntake(tx, {
        shopId: shop.shopId,
        path: SECOND,
        wait: 'reviewing',
        now: NOW,
      });
      docSaved();
      await mayFinish;
    });
    await docSavedNow;

    let knowPid!: (pid: number) => void;
    const approvePid = new Promise<number>((resolve) => (knowPid = resolve));
    const approving = db.transaction(async (tx) => {
      const [row] = await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
      knowPid(row.pid);
      return reviewShop(tx, {
        shopId: shop.shopId,
        adminId: shop.createdBy,
        decision: 'approve',
      });
    });
    try {
      await waitForLockWait(await approvePid);
    } finally {
      finish();
    }

    const [, result] = await Promise.all([saving, approving]);
    expect(result.ok === false && result.error.code).toBe('DOC_MASKING');
    const [row] = await db
      .select({ status: shops.status, waiting: businessDocWaits.path })
      .from(shops)
      .leftJoin(businessDocWaits, eq(businessDocWaits.shopId, shops.id))
      .where(eq(shops.id, shop.shopId));
    expect(row).toEqual({ status: 'pending', waiting: SECOND });
  });
});
