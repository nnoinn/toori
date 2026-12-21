// 등록증 가리기 대기(A-115, 마이그레이션 0042, #907)를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// - 이유는 세 가지만, 다시 해 본 횟수는 0 이상
// - 대기 중이면 원본 경로와 다음에 할 시각이 있고, 그만뒀으면 둘 다 비어 있다(AIREVIEW-12의 DB 몫: 그만둔 줄에 원본 경로가 남지 않는다)
// - 샵마다 한 줄이라 새 등록증을 다시 올리면 같은 줄이 새 파일로 바뀐다
// - 예약 작업 이름에 business-doc-waits(다시 가리기, 10분마다)가 있다

import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { businessDocWaits, cronRuns, menus, shops } from '@/db/schema';

import { createTestShop } from '../../tests/db/fixtures';
import {
  closeTestDb,
  describeDb,
  type TestTx,
  violatedConstraint,
  withRollback,
} from '../../tests/db/test-db';

type WaitRow = typeof businessDocWaits.$inferInsert;

const UPLOADED = new Date('2026-12-19T10:00:00+09:00');
const NEXT_TRY = new Date('2026-12-19T11:00:00+09:00');
const GAVE_UP = new Date('2026-12-26T10:00:00+09:00');

/** 새 샵에 대기 줄을 하나 넣고 어긴 제약 이름을 돌려준다. 잘 들어갔으면 undefined */
async function tryInsert(tx: TestTx, values: Partial<WaitRow> = {}) {
  const { shopId } = await createTestShop(tx);
  return violatedConstraint(tx, (t) =>
    t.insert(businessDocWaits).values({
      shopId,
      path: `shops/${shopId}/new.jpg`,
      reason: 'ai_unavailable',
      uploadedAt: UPLOADED,
      nextTryAt: NEXT_TRY,
      ...values,
    }),
  );
}

describeDb('등록증 가리기 대기 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('기다리는 이유는 세 가지만, 다시 해 본 횟수는 0 이상만 받는다', async () => {
    await withRollback(async (tx) => {
      expect(await tryInsert(tx, { reason: 'reviewing' })).toBeUndefined();
      expect(await tryInsert(tx, { reason: 'ai_limit' })).toBeUndefined();
      expect(await tryInsert(tx, { reason: 'ai_unavailable' })).toBeUndefined();
      // 기다려도 풀리지 않는 실패는 대기로 받지 않는다
      expect(await tryInsert(tx, { reason: 'not_masked' as WaitRow['reason'] })).toBe(
        'business_doc_waits_reason_check',
      );

      expect(await tryInsert(tx, { attempts: 5 })).toBeUndefined();
      expect(await tryInsert(tx, { attempts: -1 })).toBe('business_doc_waits_attempts_check');
    });
  });

  it('대기 중이면 원본과 다음에 할 시각이 있고, 그만뒀으면 둘 다 비어 있다', async () => {
    await withRollback(async (tx) => {
      const state = 'business_doc_waits_state_check';
      expect(await tryInsert(tx)).toBeUndefined();
      expect(await tryInsert(tx, { path: null })).toBe(state);
      expect(await tryInsert(tx, { nextTryAt: null })).toBe(state);
      expect(await tryInsert(tx, { path: null, nextTryAt: null })).toBe(state);

      const gaveUp = { gaveUpAt: GAVE_UP, path: null, nextTryAt: null };
      expect(await tryInsert(tx, gaveUp)).toBeUndefined();
      // 그만뒀는데 원본 경로가 남거나 다시 할 시각이 남은 줄
      expect(await tryInsert(tx, { ...gaveUp, path: 'shops/x/new.jpg' })).toBe(state);
      expect(await tryInsert(tx, { ...gaveUp, nextTryAt: NEXT_TRY })).toBe(state);
      expect(await tryInsert(tx, { gaveUpAt: GAVE_UP })).toBe(state);
    });
  });

  it('샵마다 한 줄이라 두 번째 파일은 같은 줄을 바꿔야 들어가고, 샵을 지우면 같이 지워진다', async () => {
    await withRollback(async (tx) => {
      const { shopId } = await createTestShop(tx);
      const first = {
        shopId,
        path: `shops/${shopId}/first.jpg`,
        reason: 'ai_limit',
        uploadedAt: UPLOADED,
        nextTryAt: NEXT_TRY,
      } as const;
      await tx.insert(businessDocWaits).values(first);

      const second = { ...first, path: `shops/${shopId}/second.jpg` };
      expect(await violatedConstraint(tx, (t) => t.insert(businessDocWaits).values(second))).toBe(
        'business_doc_waits_pkey',
      );
      await tx
        .insert(businessDocWaits)
        .values(second)
        .onConflictDoUpdate({ target: businessDocWaits.shopId, set: { path: second.path } });

      const waits = () =>
        tx
          .select({ path: businessDocWaits.path, attempts: businessDocWaits.attempts })
          .from(businessDocWaits)
          .where(eq(businessDocWaits.shopId, shopId));
      expect(await waits()).toEqual([{ path: second.path, attempts: 0 }]);

      // 시드·테스트 정리는 대기 줄을 따로 지우지 않는다. 대기 줄이 막으면 정리가 멈춘다
      await tx.delete(menus).where(eq(menus.shopId, shopId));
      await tx.delete(shops).where(eq(shops.id, shopId));
      expect(await waits()).toEqual([]);
    });
  });

  it('예약 작업 이름에 등록증 다시 가리기(business-doc-waits)가 있다', async () => {
    await withRollback(async (tx) => {
      const run = (job: string) =>
        violatedConstraint(tx, (t) => t.insert(cronRuns).values({ job, startedAt: UPLOADED }));
      expect.soft(await run('business-doc-waits')).toBeUndefined();
      expect.soft(await run('business-doc-wait')).toBe('cron_runs_job_check');
    });
  });
});
