// 조건 알림 저장·읽기(C-604, 연결 26 #750)를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// 한 사람 5개까지, 남의 조건은 읽지도 고치지도 지우지도 못하는지, 탈퇴한 고객은 더하지 못하는지 본다.

import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { alertConditions, customers } from '@/db/schema';

import { createTestCustomer } from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../tests/db/test-db';
import type { ParsedAlertCondition } from './alert-condition-rules';
import {
  deleteAlertConditionRow,
  insertAlertCondition,
  readAlertConditions,
  updateAlertConditionRow,
} from './alert-condition-store';

const MAX = 5;
const FULL: ParsedAlertCondition = {
  weekdays: [0, 6],
  timeRanges: ['morning', 'evening'],
  minSalePrice: 10000,
  maxSalePrice: 30000,
  sigunguCode: '41271',
  category: 'nail_lash',
  minDiscountRate: 30,
};
const ONLY_AREA: ParsedAlertCondition = {
  weekdays: [],
  timeRanges: [],
  minSalePrice: null,
  maxSalePrice: null,
  sigunguCode: '41273',
  category: null,
  minDiscountRate: null,
};

async function add(tx: TestTx, customerId: string, input: ParsedAlertCondition = ONLY_AREA) {
  const outcome = await insertAlertCondition(tx, customerId, input, MAX);
  if (!outcome.ok) throw new Error(`조건을 더하지 못함: ${outcome.code}`);
  return outcome.condition;
}

const countOf = async (tx: TestTx, customerId: string) =>
  (await tx.select().from(alertConditions).where(eq(alertConditions.customerId, customerId)))
    .length;

describeDb('조건 알림 저장 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('더한 조건을 칸 그대로(비운 칸은 빈 목록·null) 돌려주고 읽는다', async () => {
    await withRollback(async (tx) => {
      const { customerId } = await createTestCustomer(tx);
      const full = await add(tx, customerId, FULL);
      expect(full).toMatchObject(FULL);
      expect(full.id).toEqual(expect.any(String));
      expect(full.createdAt).toBeInstanceOf(Date);

      const area = await add(tx, customerId, ONLY_AREA);
      expect(area).toMatchObject(ONLY_AREA);
      expect((await readAlertConditions(tx, customerId)).map((c) => c.id).sort()).toEqual(
        [full.id, area.id].sort(),
      );
    });
  });

  it('만든 순서로 읽고, 남의 조건은 읽지 않는다', async () => {
    await withRollback(async (tx) => {
      const me = await createTestCustomer(tx);
      const other = await createTestCustomer(tx);
      // 한 트랜잭션 안에서는 now()가 같아서 만든 시각을 직접 넣는다
      const [later, earlier] = await tx
        .insert(alertConditions)
        .values([
          { customerId: me.customerId, ...ONLY_AREA, createdAt: new Date('2026-12-07T02:00:00Z') },
          { customerId: me.customerId, ...FULL, createdAt: new Date('2026-12-07T01:00:00Z') },
        ])
        .returning({ id: alertConditions.id });
      await add(tx, other.customerId);

      expect((await readAlertConditions(tx, me.customerId)).map((c) => c.id)).toEqual([
        earlier.id,
        later.id,
      ]);
    });
  });

  it('5개까지 더하고, 6번째는 TOO_MANY_CONDITIONS로 더하지 않는다', async () => {
    await withRollback(async (tx) => {
      const { customerId } = await createTestCustomer(tx);
      for (let i = 0; i < MAX; i += 1) await add(tx, customerId);
      expect(await insertAlertCondition(tx, customerId, FULL, MAX)).toEqual({
        ok: false,
        code: 'TOO_MANY_CONDITIONS',
      });
      expect(await countOf(tx, customerId)).toBe(MAX);
    });
  });

  it('남의 조건은 내 개수에 세지 않는다', async () => {
    await withRollback(async (tx) => {
      const me = await createTestCustomer(tx);
      const other = await createTestCustomer(tx);
      for (let i = 0; i < MAX; i += 1) await add(tx, other.customerId);
      for (let i = 0; i < MAX - 1; i += 1) await add(tx, me.customerId);
      expect((await insertAlertCondition(tx, me.customerId, FULL, MAX)).ok).toBe(true);
    });
  });

  it('탈퇴한 고객은 더하지 못한다', async () => {
    await withRollback(async (tx) => {
      const { customerId } = await createTestCustomer(tx);
      await tx
        .update(customers)
        .set({ withdrawnAt: new Date() })
        .where(eq(customers.id, customerId));
      expect(await insertAlertCondition(tx, customerId, FULL, MAX)).toEqual({
        ok: false,
        code: 'NO_CUSTOMER_ACCOUNT',
      });
      expect(await countOf(tx, customerId)).toBe(0);
    });
  });

  it('내 조건은 고치고, 남의 조건은 null로 고치지 않는다', async () => {
    await withRollback(async (tx) => {
      const me = await createTestCustomer(tx);
      const other = await createTestCustomer(tx);
      const mine = await add(tx, me.customerId, ONLY_AREA);
      const theirs = await add(tx, other.customerId, ONLY_AREA);

      const updated = await updateAlertConditionRow(tx, me.customerId, mine.id, FULL);
      expect(updated).toMatchObject({ ...FULL, id: mine.id });
      expect(await readAlertConditions(tx, me.customerId)).toEqual([updated]);

      // 비운 칸은 예전 값이 남지 않고 상관없음으로 돌아간다
      const cleared = await updateAlertConditionRow(tx, me.customerId, mine.id, ONLY_AREA);
      expect(cleared).toMatchObject({ ...ONLY_AREA, id: mine.id });

      expect(await updateAlertConditionRow(tx, me.customerId, theirs.id, FULL)).toBeNull();
      expect(await readAlertConditions(tx, other.customerId)).toEqual([theirs]);
    });
  });

  it('내 조건은 지우고, 남의 조건은 false로 지우지 않는다', async () => {
    await withRollback(async (tx) => {
      const me = await createTestCustomer(tx);
      const other = await createTestCustomer(tx);
      const mine = await add(tx, me.customerId);
      const theirs = await add(tx, other.customerId);

      expect(await deleteAlertConditionRow(tx, me.customerId, theirs.id)).toBe(false);
      expect(await countOf(tx, other.customerId)).toBe(1);

      expect(await deleteAlertConditionRow(tx, me.customerId, mine.id)).toBe(true);
      expect(await countOf(tx, me.customerId)).toBe(0);
      // 이미 지운 조건
      expect(await deleteAlertConditionRow(tx, me.customerId, mine.id)).toBe(false);
    });
  });
});
