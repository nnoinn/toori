// 운영자 대시보드의 '등록증 가리기 대기' 카드와 한도 경고(A-115, #907)를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// 세는 줄(한도·AI 오류)과 빼는 줄(AI 심사 중, 그만둠, 탈퇴한 샵, 승인 전 샵의 낡은 줄), 기한이 가까운 순서를 본다.
// 다른 DB 테스트가 대기 줄을 잠깐 남길 수 있어서, 한 시점의 DB만 보게(repeatable read) 하고 넣기 전과 뒤의 차이로 센다.

import { sql } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { businessDocWaits } from '@/db/schema';

import { createTestShop } from '../../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../../tests/db/test-db';
import { countDocWaits, selectDocWaitShops } from './doc-wait-queries';

const DOC = 'users/3b1557e8-0000-4000-8000-000000000002/doc.pdf';
const OLD_DOC = 'users/3b1557e8-0000-4000-8000-000000000002/old.pdf';
// 테스트 DB의 다른 줄보다 먼저 오게 아주 오래전에 올린 것으로 둔다
const OLDEST = new Date('2001-01-01T09:00:00+09:00');
const OLDER = new Date('2001-01-02T09:00:00+09:00');
const NEXT = new Date('2001-01-01T10:00:00+09:00');

async function oneSnapshot(tx: TestTx) {
  await tx.execute(sql`set transaction isolation level repeatable read`);
}

async function waitFor(
  tx: TestTx,
  shop: Partial<Parameters<typeof createTestShop>[1]>,
  row: Partial<typeof businessDocWaits.$inferInsert>,
) {
  const { shopId } = await createTestShop(tx, { businessDocPath: DOC, ...shop });
  await tx.insert(businessDocWaits).values({
    shopId,
    path: DOC,
    reason: 'ai_limit',
    uploadedAt: OLDEST,
    nextTryAt: NEXT,
    ...row,
  });
  return shopId;
}

describeDb('등록증 가리기 대기 카드·한도 경고 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('한도와 AI 오류로 기다리는 등록증을 이유마다 세고, AI 심사 중·그만둠·탈퇴·낡은 줄은 세지 않는다', async () => {
    await withRollback(async (tx) => {
      await oneSnapshot(tx);
      const before = await countDocWaits(tx);
      await waitFor(tx, { status: 'pending' }, {});
      await waitFor(tx, { status: 'approved', businessDocPath: OLD_DOC }, {});
      await waitFor(
        tx,
        { status: 'approved', businessDocPath: OLD_DOC },
        { reason: 'ai_unavailable' },
      );
      // 세지 않는 줄
      await waitFor(tx, { status: 'pending' }, { reason: 'reviewing' });
      await waitFor(
        tx,
        { status: 'approved', businessDocPath: OLD_DOC },
        {
          path: null,
          nextTryAt: null,
          gaveUpAt: NEXT,
        },
      );
      await waitFor(tx, { status: 'withdrawn' }, {});
      await waitFor(tx, { status: 'pending', businessDocPath: OLD_DOC }, {});
      const after = await countDocWaits(tx);
      expect({
        ai_limit: after.ai_limit - before.ai_limit,
        ai_unavailable: after.ai_unavailable - before.ai_unavailable,
      }).toEqual({ ai_limit: 2, ai_unavailable: 1 });
    });
  });

  it('기다리는 샵을 먼저 올린 것(기한이 가까운 것)부터 정한 수만큼 주고, 기한은 올린 때부터 7일이다', async () => {
    await withRollback(async (tx) => {
      await oneSnapshot(tx);
      const later = await waitFor(
        tx,
        { name: '나중 샵' },
        { uploadedAt: OLDER, reason: 'ai_unavailable' },
      );
      const first = await waitFor(tx, { name: '먼저 샵' }, {});
      await waitFor(
        tx,
        { status: 'pending' },
        { reason: 'reviewing', uploadedAt: new Date('2000-01-01') },
      );
      expect(await selectDocWaitShops(tx, 2)).toEqual([
        {
          shopId: first,
          name: '먼저 샵',
          reason: 'ai_limit',
          deadline: new Date('2001-01-08T09:00:00+09:00'),
        },
        {
          shopId: later,
          name: '나중 샵',
          reason: 'ai_unavailable',
          deadline: new Date('2001-01-09T09:00:00+09:00'),
        },
      ]);
      expect(await selectDocWaitShops(tx, 1)).toHaveLength(1);
    });
  });
});
