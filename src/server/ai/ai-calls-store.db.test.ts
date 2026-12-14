// AI 호출 기록(ai_calls) 세기·남기기를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다 (연결 30, 0034).

import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { aiCalls, owners } from '@/db/schema';

import { createTestUser } from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../tests/db/test-db';
import { countAiCalls, insertAiCall } from './ai-calls-store';

type Db = Parameters<typeof countAiCalls>[0];

/** 지금: 2026-12-08 12:00(한국 시간) */
const NOW = new Date('2026-12-08T12:00:00+09:00');
const kst = (at: string) => new Date(`${at}+09:00`);

async function createOwner(tx: TestTx) {
  const userId = await createTestUser(tx);
  const [owner] = await tx
    .insert(owners)
    .values({ userId, name: '테스트 원장', phone: '000-0000-0000' })
    .returning();
  return owner.id;
}

async function addCall(
  tx: TestTx,
  ownerId: string,
  purpose: 'menu_photo' | 'business_doc',
  createdAt: Date,
) {
  await tx
    .insert(aiCalls)
    .values({ purpose, ownerId, model: 'claude-haiku-5-5', ok: true, createdAt });
}

describeDb('AI 호출 기록 세기·남기기 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('목적이 같은 이번 달(한국 시간 1일 0시부터) 줄을 모든 원장님 합계와 이 원장님으로 센다', async () => {
    await withRollback(async (tx) => {
      const ownerA = await createOwner(tx);
      const ownerB = await createOwner(tx);
      await addCall(tx, ownerA, 'menu_photo', kst('2026-12-01T00:00:00'));
      await addCall(tx, ownerA, 'menu_photo', kst('2026-12-07T23:59:59'));
      await addCall(tx, ownerA, 'menu_photo', kst('2026-11-30T23:59:59'));
      await addCall(tx, ownerB, 'menu_photo', kst('2026-12-05T10:00:00'));
      await addCall(tx, ownerA, 'business_doc', kst('2026-12-03T10:00:00'));
      const db = tx as unknown as Db;
      expect(await countAiCalls(db, { purpose: 'menu_photo', ownerId: ownerA, now: NOW })).toEqual({
        monthTotal: 3,
        ownerMonth: 2,
        ownerDay: 0,
      });
      expect(
        await countAiCalls(db, { purpose: 'business_doc', ownerId: ownerA, now: NOW }),
      ).toEqual({ monthTotal: 1, ownerMonth: 1, ownerDay: 0 });
    });
  });

  it('오늘(한국 시간 0시부터) 줄은 이 원장님 것만 하루 수로 센다', async () => {
    await withRollback(async (tx) => {
      const ownerA = await createOwner(tx);
      const ownerB = await createOwner(tx);
      await addCall(tx, ownerA, 'menu_photo', kst('2026-12-08T00:00:00'));
      await addCall(tx, ownerA, 'menu_photo', kst('2026-12-08T11:59:00'));
      await addCall(tx, ownerA, 'menu_photo', kst('2026-12-07T23:59:59'));
      await addCall(tx, ownerB, 'menu_photo', kst('2026-12-08T09:00:00'));
      const db = tx as unknown as Db;
      expect(await countAiCalls(db, { purpose: 'menu_photo', ownerId: ownerA, now: NOW })).toEqual({
        monthTotal: 4,
        ownerMonth: 3,
        ownerDay: 2,
      });
      expect(await countAiCalls(db, { purpose: 'menu_photo', ownerId: ownerB, now: NOW })).toEqual({
        monthTotal: 4,
        ownerMonth: 1,
        ownerDay: 1,
      });
    });
  });

  it('줄이 없으면 모두 0이다', async () => {
    await withRollback(async (tx) => {
      const owner = await createOwner(tx);
      expect(
        await countAiCalls(tx as unknown as Db, {
          purpose: 'business_doc',
          ownerId: owner,
          now: NOW,
        }),
      ).toEqual({ monthTotal: 0, ownerMonth: 0, ownerDay: 0 });
    });
  });

  it('부른 것을 모델·성공 여부·실패 코드·토큰과 함께 한 줄 남긴다', async () => {
    await withRollback(async (tx) => {
      const owner = await createOwner(tx);
      await insertAiCall(tx as unknown as Db, {
        purpose: 'business_doc',
        ownerId: owner,
        model: 'claude-haiku-5-5',
        ok: false,
        error: 'AI_UNREADABLE',
        inputTokens: 1500,
        outputTokens: 30,
      });
      const rows = await tx.select().from(aiCalls).where(eq(aiCalls.ownerId, owner));
      expect(rows).toEqual([
        expect.objectContaining({
          purpose: 'business_doc',
          model: 'claude-haiku-5-5',
          ok: false,
          error: 'AI_UNREADABLE',
          inputTokens: 1500,
          outputTokens: 30,
        }),
      ]);
    });
  });
});
