// 원장님이 새 등록증을 저장하는 중에 운영자가 승인할 때와 정기 작업이 겹칠 때(AIREVIEW-12, #907)를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// 연결이 둘 이상이고 데이터가 저장(커밋)돼 있어야 해서, 따로 둔 DB(connectCommittedDb)에 저장하고 끝에 지운다.

import { eq, sql, TransactionRollbackError } from 'drizzle-orm';
import { authUsers } from 'drizzle-orm/supabase';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { businessDocWaits, menus, owners, profiles, shops } from '@/db/schema';

import { createTestShop, seenShop } from '../../../tests/db/fixtures';
import { type CommittedDb, connectCommittedDb, describeDb } from '../../../tests/db/test-db';
import { claimDocWait } from './business-doc-wait-retry-store';
import { recordBusinessDocIntake } from './business-doc-wait-store';
import { reviewShop } from './review-store';

const NOW = new Date('2026-12-21T09:00:00+09:00');
const FIRST = 'users/user-1/first.jpg';
const SECOND = 'users/user-1/second.jpg';

describeDb('가리기 대기가 다른 일과 겹칠 때 (실제 DB, 연결 여러 개)', () => {
  let db: CommittedDb;
  let shop: { shopId: string; createdBy: string };

  beforeAll(async () => {
    // 잠금을 끝없이 기다리면 3초 뒤 실패시킨다(테스트가 멈추지 않게)
    db = connectCommittedDb({ lock_timeout: 3000 });
    shop = await db.transaction((tx) =>
      createTestShop(tx, { name: '[동시 테스트] 가리기 대기 샵', businessDocPath: FIRST }),
    );
  });

  afterAll(async () => {
    if (!db) return;
    if (shop) {
      await db.transaction(async (tx) => {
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

  it('저장이 끝날 때까지 기다렸다가 등록증이 바뀐 것을 보고 승인하지 않는다', async () => {
    // 운영자는 원장님이 저장하기 전의 화면을 보고 있다
    const seen = await seenShop(db, shop.shopId);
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
    const results: Awaited<ReturnType<typeof reviewShop>>[] = [];
    // 승인은 결과만 보고 되돌린다. 운영자 작업 기록은 지울 수 없어서(#372) 저장되면 끝에 샵을 지우지 못한다
    const approving = db
      .transaction(async (tx) => {
        const [row] = await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
        knowPid(row.pid);
        results.push(
          await reviewShop(tx, {
            shopId: shop.shopId,
            adminId: shop.createdBy,
            seen,
            decision: 'approve',
          }),
        );
        tx.rollback();
      })
      .catch((error) => {
        if (!(error instanceof TransactionRollbackError)) throw error;
      });
    try {
      await waitForLockWait(await approvePid);
    } finally {
      finish();
    }

    await Promise.all([saving, approving]);
    expect(results.map((result) => (result.ok ? 'ok' : result.error.code))).toEqual([
      'CHANGED_MEANWHILE',
    ]);
    const [saved] = await db
      .select({ path: businessDocWaits.path })
      .from(businessDocWaits)
      .where(eq(businessDocWaits.shopId, shop.shopId));
    expect(saved.path).toBe(SECOND);
  });

  it('정기 작업이 겹쳐도 다른 쪽이 보는 중인 파일은 기다리지 않고 건너뛴다', async () => {
    const doc = { shopId: shop.shopId, path: SECOND };
    await recordBusinessDocIntake(db, { ...doc, wait: 'ai_unavailable', now: NOW });
    await db.transaction(async (other) => {
      await other
        .select({ path: businessDocWaits.path })
        .from(businessDocWaits)
        .where(eq(businessDocWaits.shopId, shop.shopId))
        .for('update');
      expect(await claimDocWait(db, { now: NOW, doc })).toBeNull();
    });
    // 다른 쪽이 끝나면 다시 고를 수 있다
    expect(await claimDocWait(db, { now: NOW, doc })).toMatchObject({ ...doc, attempts: 1 });
  });
});
