// 등록증 가리기 대기 줄(A-115 '가리기 대기', #907, 0042)을 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// 다음에 할 시각의 계산은 business-doc-wait-rules.test.ts, 표의 제약은 src/db/business-doc-waits.db.test.ts가 본다.

import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';

import { businessDocWaits, shops } from '@/db/schema';

import { createTestShop } from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../tests/db/test-db';
import {
  clearDocWait,
  docIsWaiting,
  holdReviewedDoc,
  isShopDocWaiting,
  recordBusinessDocIntake,
} from './business-doc-wait-store';

type Db = Parameters<typeof recordBusinessDocIntake>[0] & Parameters<typeof holdReviewedDoc>[0];
const asDb = (tx: TestTx) => tx as unknown as Db;

const FOLDER = 'users/3b1557e8-0000-4000-8000-000000000001';
const FIRST = `${FOLDER}/first.pdf`;
const SECOND = `${FOLDER}/second.pdf`;
const NOW = new Date('2026-12-21T09:00:00+09:00');
const LATER = new Date('2026-12-22T09:00:00+09:00');

const waitRow = async (tx: TestTx, shopId: string) =>
  (await tx.select().from(businessDocWaits).where(eq(businessDocWaits.shopId, shopId)))[0] ?? null;

describeDb('등록증 가리기 대기 줄 (실제 DB)', () => {
  afterAll(closeTestDb);

  describe('recordBusinessDocIntake', () => {
    it('기다릴 이유가 있으면 원본 경로·이유·올린 시각·다음에 할 시각을 남긴다', async () => {
      await withRollback(async (tx) => {
        const { shopId } = await createTestShop(tx, { businessDocPath: FIRST });
        const other = await createTestShop(tx, { businessDocPath: SECOND });
        expect(
          await recordBusinessDocIntake(asDb(tx), {
            shopId,
            path: FIRST,
            wait: 'reviewing',
            now: NOW,
          }),
        ).toBeNull();
        expect(await waitRow(tx, shopId)).toMatchObject({
          path: FIRST,
          reason: 'reviewing',
          uploadedAt: NOW,
          attempts: 0,
          nextTryAt: new Date('2026-12-21T09:30:00+09:00'),
          gaveUpAt: null,
        });
        expect(await waitRow(tx, other.shopId)).toBeNull();
      });
    });

    it('새 등록증을 다시 올리면 같은 줄을 새 파일로 바꾸고, 이제 지울 앞 파일의 경로를 준다', async () => {
      await withRollback(async (tx) => {
        const { shopId } = await createTestShop(tx, { status: 'approved' });
        await recordBusinessDocIntake(asDb(tx), {
          shopId,
          path: FIRST,
          wait: 'ai_unavailable',
          now: NOW,
        });
        await tx
          .update(businessDocWaits)
          .set({ attempts: 3 })
          .where(eq(businessDocWaits.shopId, shopId));
        expect(
          await recordBusinessDocIntake(asDb(tx), {
            shopId,
            path: SECOND,
            wait: 'ai_unavailable',
            now: LATER,
          }),
        ).toBe(FIRST);
        // 횟수와 7일도 새 파일부터 다시 센다
        expect(await waitRow(tx, shopId)).toMatchObject({
          path: SECOND,
          uploadedAt: LATER,
          attempts: 0,
          nextTryAt: new Date('2026-12-22T10:00:00+09:00'),
        });
      });
    });

    it('같은 파일이면 지울 것이 없고, 원본을 지우고 그만둔 줄은 새 파일로 다시 기다린다', async () => {
      await withRollback(async (tx) => {
        const { shopId } = await createTestShop(tx, { status: 'approved' });
        const wait = { shopId, wait: 'ai_unavailable', now: NOW } as const;
        await recordBusinessDocIntake(asDb(tx), { ...wait, path: FIRST });
        expect(await recordBusinessDocIntake(asDb(tx), { ...wait, path: FIRST })).toBeNull();
        await tx
          .update(businessDocWaits)
          .set({ path: null, nextTryAt: null, gaveUpAt: NOW })
          .where(eq(businessDocWaits.shopId, shopId));
        expect(await recordBusinessDocIntake(asDb(tx), { ...wait, path: SECOND })).toBeNull();
        expect(await waitRow(tx, shopId)).toMatchObject({ path: SECOND, gaveUpAt: null });
      });
    });

    it('가렸거나 가릴 것이 없으면 그 샵의 줄만 지우고, 기다리던 앞 파일의 경로를 준다', async () => {
      await withRollback(async (tx) => {
        const { shopId } = await createTestShop(tx, { status: 'approved' });
        const other = await createTestShop(tx, { status: 'approved' });
        for (const id of [shopId, other.shopId]) {
          await recordBusinessDocIntake(asDb(tx), {
            shopId: id,
            path: FIRST,
            wait: 'ai_limit',
            now: NOW,
          });
        }
        const done = { shopId, path: SECOND, wait: null, now: LATER };
        expect(await recordBusinessDocIntake(asDb(tx), done)).toBe(FIRST);
        expect(await waitRow(tx, shopId)).toBeNull();
        expect(await waitRow(tx, other.shopId)).not.toBeNull();
        // 기다리던 것이 없으면 아무 일도 없다
        expect(await recordBusinessDocIntake(asDb(tx), done)).toBeNull();
      });
    });
  });

  describe('holdReviewedDoc·clearDocWait', () => {
    it('AI 심사가 확인하지 못하면 이유와 다음에 할 시각을 바꾼다. 올린 시각은 그대로다', async () => {
      await withRollback(async (tx) => {
        const { shopId } = await createTestShop(tx, { businessDocPath: FIRST });
        const target = { shopId, path: FIRST };
        await recordBusinessDocIntake(asDb(tx), { ...target, wait: 'reviewing', now: NOW });
        const now = new Date('2026-12-21T09:02:00+09:00');
        expect(await holdReviewedDoc(asDb(tx), { ...target, reason: 'ai_unavailable', now })).toBe(
          true,
        );
        expect(await waitRow(tx, shopId)).toMatchObject({
          path: FIRST,
          reason: 'ai_unavailable',
          uploadedAt: NOW,
          nextTryAt: new Date('2026-12-21T10:00:00+09:00'),
        });
      });
    });

    it('그 사이 다른 등록증으로 바뀌었거나 줄이 없으면 아무것도 바꾸지 않는다', async () => {
      await withRollback(async (tx) => {
        const { shopId } = await createTestShop(tx, { businessDocPath: SECOND });
        const old = { shopId, path: FIRST };
        const hold = () =>
          holdReviewedDoc(asDb(tx), { ...old, reason: 'ai_limit' as const, now: LATER });
        expect(await hold()).toBe(false);
        expect(await waitRow(tx, shopId)).toBeNull();

        await recordBusinessDocIntake(asDb(tx), {
          shopId,
          path: SECOND,
          wait: 'reviewing',
          now: NOW,
        });
        expect(await hold()).toBe(false);
        await clearDocWait(asDb(tx), old);
        expect(await waitRow(tx, shopId)).toMatchObject({ path: SECOND, reason: 'reviewing' });
        await clearDocWait(asDb(tx), { shopId, path: SECOND });
        expect(await waitRow(tx, shopId)).toBeNull();
      });
    });
  });

  it('docIsWaiting을 고르는 칸으로 써도 그 샵의 지금 등록증만 본다(등록증 열기)', async () => {
    await withRollback(async (tx) => {
      const { shopId } = await createTestShop(tx, { businessDocPath: FIRST });
      const other = await createTestShop(tx, { businessDocPath: FIRST });
      const replaced = await createTestShop(tx, { businessDocPath: SECOND });
      for (const id of [shopId, replaced.shopId]) {
        await recordBusinessDocIntake(asDb(tx), {
          shopId: id,
          path: FIRST,
          wait: 'reviewing',
          now: NOW,
        });
      }
      const waiting = async (id: string) =>
        (
          await tx
            .select({ waiting: docIsWaiting(asDb(tx)).mapWith(Boolean) })
            .from(shops)
            .where(eq(shops.id, id))
        )[0].waiting;
      expect.soft(await waiting(shopId)).toBe(true);
      expect.soft(await waiting(other.shopId)).toBe(false);
      expect.soft(await waiting(replaced.shopId)).toBe(false);
    });
  });

  it('isShopDocWaiting은 샵의 지금 등록증이 기다리는 파일과 같을 때만 참이다', async () => {
    await withRollback(async (tx) => {
      const { shopId } = await createTestShop(tx, { businessDocPath: FIRST });
      const other = await createTestShop(tx, { businessDocPath: FIRST });
      expect.soft(await isShopDocWaiting(asDb(tx), shopId)).toBe(false);
      await recordBusinessDocIntake(asDb(tx), {
        shopId,
        path: FIRST,
        wait: 'reviewing',
        now: NOW,
      });
      expect.soft(await isShopDocWaiting(asDb(tx), shopId)).toBe(true);
      // 다른 샵의 대기는 상관없다
      expect.soft(await isShopDocWaiting(asDb(tx), other.shopId)).toBe(false);
      // 승인된 샵처럼 샵이 다른(예전) 등록증을 쓰고 있으면 그 등록증은 기다리는 파일이 아니다
      await tx.update(shops).set({ businessDocPath: SECOND }).where(eq(shops.id, shopId));
      expect.soft(await isShopDocWaiting(asDb(tx), shopId)).toBe(false);
    });
  });
});
