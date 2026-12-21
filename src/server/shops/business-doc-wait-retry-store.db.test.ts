// 등록증 다시 가리기의 줄 고르기·바꾸기·그만두기(A-115 '가리기 대기', AIREVIEW-12, #907)를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// 순서와 파일 지우기는 business-doc-wait-run.test.ts, 다음에 할 시각은 business-doc-wait-rules.test.ts가 본다.

import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';

import type { getDb } from '@/db';
import { businessDocWaits, shops } from '@/db/schema';

import { createTestShop } from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../tests/db/test-db';
import {
  claimDocWait,
  dropStaleDocWait,
  finishDocWait,
  giveUpDocWait,
  postponeDocWait,
  readDocReissues,
  readExpiredDocWaits,
  readLimitedDocWaits,
  readStaleDocWaits,
} from './business-doc-wait-retry-store';

const asDb = (tx: TestTx) => tx as unknown as ReturnType<typeof getDb>;
const at = (text: string) => new Date(`${text}+09:00`);

const NOW = at('2026-12-21T09:00:00');
const OLD = 'shops/s/old.pdf';
const WAITING = 'shops/s/waiting.pdf';
const PAINTED = 'shops/s/painted.jpg';
const LIMIT = 50;

type Wait = Partial<typeof businessDocWaits.$inferInsert>;

/** 샵과 대기 줄. 기본은 1시간 전에 올려서 지금 다시 할 때가 된 것 */
async function waitingShop(
  tx: TestTx,
  shop: Parameters<typeof createTestShop>[1],
  wait: Wait = {},
) {
  const created = await createTestShop(tx, shop);
  await tx.insert(businessDocWaits).values({
    shopId: created.shopId,
    path: WAITING,
    reason: 'ai_unavailable',
    uploadedAt: at('2026-12-21T08:00:00'),
    nextTryAt: NOW,
    ...wait,
  });
  return created;
}

const waitRow = async (tx: TestTx, shopId: string) =>
  (await tx.select().from(businessDocWaits).where(eq(businessDocWaits.shopId, shopId)))[0] ?? null;
const docPath = async (tx: TestTx, shopId: string) =>
  (await tx.select({ path: shops.businessDocPath }).from(shops).where(eq(shops.id, shopId)))[0]
    .path;
const ids = (rows: readonly { shopId: string }[]) => rows.map((row) => row.shopId);

describeDb('등록증 다시 가리기 (실제 DB)', () => {
  afterAll(closeTestDb);

  describe('claimDocWait 다시 볼 파일 고르기', () => {
    it('때가 된 것 중 가장 오래 기다린 하나를 고르고, 횟수와 다음에 할 때를 먼저 저장한다', async () => {
      await withRollback(async (tx) => {
        await waitingShop(tx, {}, { nextTryAt: at('2026-12-21T09:00:01') });
        await waitingShop(tx, {}, { nextTryAt: at('2026-12-21T08:59:00') });
        const first = await waitingShop(tx, {}, { nextTryAt: at('2026-12-21T08:50:00') });
        expect.soft(await claimDocWait(asDb(tx), { now: NOW })).toMatchObject({
          shopId: first.shopId,
          path: WAITING,
          uploadedAt: at('2026-12-21T08:00:00'),
          attempts: 1,
        });
        // 올린 시각(8시)부터 1시간을 썼으니 다음은 6시간 뒤다
        expect.soft(await waitRow(tx, first.shopId)).toMatchObject({
          attempts: 1,
          nextTryAt: at('2026-12-21T14:00:00'),
          path: WAITING,
        });
      });
    });

    it('이어서 고르면 다음 파일이고, 아직 때가 되지 않은 것은 고르지 않는다', async () => {
      await withRollback(async (tx) => {
        const a = await waitingShop(tx, {}, { nextTryAt: at('2026-12-21T08:50:00') });
        const b = await waitingShop(tx, {}, { nextTryAt: at('2026-12-21T08:55:00') });
        const c = await waitingShop(tx, {}, { nextTryAt: at('2026-12-21T09:00:01') });
        const names = new Map([
          [a.shopId, 'a'],
          [b.shopId, 'b'],
          [c.shopId, 'c'],
        ]);
        const claimed = [];
        for (let i = 0; i < 3; i += 1) claimed.push(await claimDocWait(asDb(tx), { now: NOW }));
        expect
          .soft(claimed.map((doc) => (doc ? names.get(doc.shopId) : null)).join())
          .toEqual('a,b,');
      });
    });

    it('탈퇴한 샵과 그만둔 줄은 고르지 않는다', async () => {
      await withRollback(async (tx) => {
        await waitingShop(tx, { status: 'withdrawn', businessDocPath: WAITING });
        await waitingShop(tx, {}, { path: null, nextTryAt: null, gaveUpAt: NOW });
        expect.soft(await claimDocWait(asDb(tx), { now: NOW })).toBeNull();
      });
    });

    it('파일을 정해 주면 때가 되지 않았어도 고르고, 그 사이 다른 파일로 바뀌었으면 고르지 않는다', async () => {
      await withRollback(async (tx) => {
        const { shopId } = await waitingShop(tx, {}, { nextTryAt: at('2026-12-28T08:00:00') });
        const claim = (path: string) => claimDocWait(asDb(tx), { now: NOW, doc: { shopId, path } });
        expect.soft(await claim(OLD)).toBeNull();
        expect.soft(await claim(WAITING)).toMatchObject({ shopId, attempts: 1 });
      });
    });
  });

  it('postponeDocWait: 이유와 다음에 할 때를 바꾼다. 한도에 걸린 것은 횟수에 세지 않는다', async () => {
    await withRollback(async (tx) => {
      const { shopId } = await waitingShop(tx, {}, { reason: 'reviewing', attempts: 1 });
      const doc = {
        shopId,
        path: WAITING,
        ownerId: 'unused',
        uploadedAt: at('2026-12-21T08:00:00'),
        attempts: 2,
      };
      await postponeDocWait(asDb(tx), doc, { reason: 'ai_unavailable', now: NOW });
      expect.soft(await waitRow(tx, shopId)).toMatchObject({
        reason: 'ai_unavailable',
        attempts: 2,
        nextTryAt: at('2026-12-22T08:00:00'),
      });
      await postponeDocWait(asDb(tx), doc, { reason: 'ai_limit', now: NOW });
      expect.soft(await waitRow(tx, shopId)).toMatchObject({
        reason: 'ai_limit',
        attempts: 1,
        // 다음 달 1일보다 7일 기한이 먼저 온다
        nextTryAt: at('2026-12-28T08:00:00'),
      });
      // 그 사이 다른 파일로 바뀌었으면 그대로 둔다
      await postponeDocWait(
        asDb(tx),
        { ...doc, path: OLD },
        { reason: 'ai_unavailable', now: NOW },
      );
      expect.soft(await waitRow(tx, shopId)).toMatchObject({ reason: 'ai_limit', path: WAITING });
    });
  });

  describe('finishDocWait 가린 등록증으로 바꾸기', () => {
    it('승인 전 샵은 원본에서, 승인된 샵은 예전 등록증에서 새 파일로 바뀌고 대기가 끝난다', async () => {
      await withRollback(async (tx) => {
        const pending = await waitingShop(tx, { status: 'pending', businessDocPath: WAITING });
        const approved = await waitingShop(tx, { status: 'approved', businessDocPath: OLD });
        const other = await waitingShop(tx, { status: 'approved', businessDocPath: OLD });
        for (const { shopId } of [pending, approved]) {
          expect.soft(await finishDocWait(asDb(tx), { shopId, path: WAITING }, PAINTED)).toBe(true);
          expect.soft(await docPath(tx, shopId)).toBe(PAINTED);
          expect.soft(await waitRow(tx, shopId)).toBeNull();
        }
        expect.soft(await docPath(tx, other.shopId)).toBe(OLD);
        expect.soft(await waitRow(tx, other.shopId)).not.toBeNull();
      });
    });

    it('그 사이 새 등록증을 올렸거나 샵이 다른 등록증을 쓰면 아무것도 바꾸지 않는다', async () => {
      await withRollback(async (tx) => {
        // 승인된 샵에 운영자가 더 새 등록증을 올렸다(대기 줄이 새 파일로 바뀜)
        const newer = await waitingShop(tx, { status: 'approved', businessDocPath: OLD });
        expect
          .soft(
            await finishDocWait(
              asDb(tx),
              { shopId: newer.shopId, path: 'shops/s/first.pdf' },
              PAINTED,
            ),
          )
          .toBe(false);
        expect.soft(await docPath(tx, newer.shopId)).toBe(OLD);
        expect.soft(await waitRow(tx, newer.shopId)).toMatchObject({ path: WAITING });
        // 승인 전 샵이 그 뒤에 다른 등록증을 저장했다
        const replaced = await waitingShop(tx, { status: 'rejected', businessDocPath: OLD });
        const doc = { shopId: replaced.shopId, path: WAITING };
        expect.soft(await finishDocWait(asDb(tx), doc, PAINTED)).toBe(false);
        expect.soft(await docPath(tx, replaced.shopId)).toBe(OLD);
      });
    });
  });

  describe('giveUpDocWait 그만두기', () => {
    it('승인 전 샵의 등록증은 지움으로 표시하고, 승인된 샵은 예전 등록증을 그대로 쓴다. 줄은 남는다', async () => {
      await withRollback(async (tx) => {
        const pending = await waitingShop(tx, { status: 'pending', businessDocPath: WAITING });
        const approved = await waitingShop(tx, { status: 'approved', businessDocPath: OLD });
        for (const { shopId } of [pending, approved]) {
          expect.soft(await giveUpDocWait(asDb(tx), { shopId, path: WAITING }, NOW)).toBe(true);
          expect.soft(await waitRow(tx, shopId)).toMatchObject({
            path: null,
            nextTryAt: null,
            gaveUpAt: NOW,
          });
        }
        expect.soft(await docPath(tx, pending.shopId)).toBe(`deleted/${WAITING}`);
        expect.soft(await docPath(tx, approved.shopId)).toBe(OLD);
        // 두 번 하지 않는다
        const again = { shopId: approved.shopId, path: WAITING };
        expect.soft(await giveUpDocWait(asDb(tx), again, NOW)).toBe(false);
      });
    });

    it('그 사이 새 등록증을 올렸으면 새 파일의 대기를 그대로 둔다', async () => {
      await withRollback(async (tx) => {
        const { shopId } = await waitingShop(tx, { businessDocPath: WAITING });
        expect.soft(await giveUpDocWait(asDb(tx), { shopId, path: OLD }, NOW)).toBe(false);
        expect.soft(await waitRow(tx, shopId)).toMatchObject({ path: WAITING, gaveUpAt: null });
        expect.soft(await docPath(tx, shopId)).toBe(WAITING);
      });
    });
  });

  it('쓰이지 않는 파일: 승인 전 샵이 다른 등록증을 쓰는 것만 고르고 줄을 지운다', async () => {
    await withRollback(async (tx) => {
      const stale = await waitingShop(tx, { status: 'pending', businessDocPath: OLD });
      const staleRejected = await waitingShop(tx, { status: 'rejected', businessDocPath: OLD });
      const same = await waitingShop(tx, { status: 'pending', businessDocPath: WAITING });
      // 승인된 샵은 예전 등록증을 쓰는 것이 맞고, 탈퇴한 샵은 돌아올 수 있다
      const approved = await waitingShop(tx, { status: 'approved', businessDocPath: OLD });
      const withdrawn = await waitingShop(tx, { status: 'withdrawn', businessDocPath: OLD });

      const found = ids(await readStaleDocWaits(asDb(tx), LIMIT));
      expect.soft(found).toEqual(expect.arrayContaining([stale.shopId, staleRejected.shopId]));
      for (const kept of [same, approved, withdrawn]) {
        expect.soft(found).not.toContain(kept.shopId);
        expect
          .soft(await dropStaleDocWait(asDb(tx), { shopId: kept.shopId, path: WAITING }))
          .toBe(false);
        expect.soft(await waitRow(tx, kept.shopId)).not.toBeNull();
      }
      const doc = { shopId: stale.shopId, path: WAITING };
      expect.soft(await dropStaleDocWait(asDb(tx), doc)).toBe(true);
      expect.soft(await waitRow(tx, stale.shopId)).toBeNull();
      expect.soft(await docPath(tx, stale.shopId)).toBe(OLD);
    });
  });

  it('기한: 올린 지 7일이 된 것부터 고른다. 탈퇴한 샵도 원본은 지우고, 이미 그만둔 줄은 뺀다', async () => {
    await withRollback(async (tx) => {
      const day7 = { uploadedAt: at('2026-12-14T09:00:00') };
      const expired = await waitingShop(tx, {}, day7);
      const withdrawn = await waitingShop(tx, { status: 'withdrawn' }, day7);
      const before = await waitingShop(tx, {}, { uploadedAt: at('2026-12-14T09:00:01') });
      const gone = await waitingShop(
        tx,
        {},
        { ...day7, path: null, nextTryAt: null, gaveUpAt: NOW },
      );
      const found = ids(await readExpiredDocWaits(asDb(tx), NOW, LIMIT));
      expect.soft(found).toEqual(expect.arrayContaining([expired.shopId, withdrawn.shopId]));
      expect.soft(found).not.toContain(before.shopId);
      expect.soft(found).not.toContain(gone.shopId);
    });
  });

  it('한도 때문에 기다리는 것만 오래된 것부터 고른다. 탈퇴한 샵은 뺀다', async () => {
    await withRollback(async (tx) => {
      const limited = { reason: 'ai_limit', nextTryAt: at('2026-12-27T08:00:00') } as const;
      const second = await waitingShop(
        tx,
        {},
        { ...limited, uploadedAt: at('2026-12-20T09:00:00') },
      );
      const first = await waitingShop(
        tx,
        {},
        { ...limited, uploadedAt: at('2026-12-20T08:00:00') },
      );
      const error = await waitingShop(tx, {});
      const withdrawn = await waitingShop(tx, { status: 'withdrawn' }, limited);
      const found = await readLimitedDocWaits(asDb(tx), LIMIT);
      const mine = ids(found).filter((id) =>
        [first, second, error, withdrawn].some((shop) => shop.shopId === id),
      );
      expect
        .soft(
          mine
            .map((id) =>
              id === first.shopId
                ? 'first'
                : id === second.shopId
                  ? 'second'
                  : id === error.shopId
                    ? 'error'
                    : 'withdrawn',
            )
            .join(),
        )
        .toEqual('first,second');
      const [owner] = await tx
        .select({ ownerId: shops.ownerId })
        .from(shops)
        .where(eq(shops.id, first.shopId));
      expect.soft(found.find((row) => row.shopId === first.shopId)).toMatchObject(owner);
    });
  });

  it('다시 발급 안내: 그 시각부터 그만둔 샵의 원장님. 승인된 샵인지 알려 주고, 탈퇴한 샵은 뺀다', async () => {
    await withRollback(async (tx) => {
      const gaveUp = { path: null, nextTryAt: null, gaveUpAt: NOW };
      const approved = await waitingShop(tx, { status: 'approved' }, gaveUp);
      const pending = await waitingShop(tx, { status: 'pending' }, gaveUp);
      const withdrawn = await waitingShop(tx, { status: 'withdrawn' }, gaveUp);
      const earlier = await waitingShop(tx, {}, { ...gaveUp, gaveUpAt: at('2026-12-21T08:59:59') });
      const still = await waitingShop(tx, {});
      const found = await readDocReissues(asDb(tx), NOW);
      const uploadedAt = at('2026-12-21T08:00:00');
      expect.soft(found).toEqual(
        expect.arrayContaining([
          { shopId: approved.shopId, ownerUserId: approved.createdBy, approved: true, uploadedAt },
          { shopId: pending.shopId, ownerUserId: pending.createdBy, approved: false, uploadedAt },
        ]),
      );
      for (const shop of [withdrawn, earlier, still]) {
        expect.soft(ids(found)).not.toContain(shop.shopId);
      }
    });
  });
});
