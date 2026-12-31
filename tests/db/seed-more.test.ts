// 샘플 더 넣기(scripts/seed-more.mjs)가 실제 DB 제약을 통과하고, 아무것도 지우지 않고, 다시 실행해도 겹쳐 넣지 않는지 확인한다.

import type postgres from 'postgres';
import { expect, it } from 'vitest';

import { seedDevData } from '../../scripts/seed.mjs';
import { SEED_ACCOUNTS } from '../../scripts/seed-data.mjs';
import { addMoreSamples } from '../../scripts/seed-more.mjs';
import { MORE_ACCOUNTS } from '../../scripts/seed-more-data.mjs';

import { describeDb, withRollbackSql } from './test-db';

const NOW = new Date('2027-01-05T14:20:00+09:00');
const ACCOUNTS = [...SEED_ACCOUNTS, ...MORE_ACCOUNTS] as readonly { key: string; email: string }[];

/** 매물·예약의 id. 다시 읽었을 때 앞의 것이 모두 있으면 지운 것이 없다 */
async function readIds(sql: postgres.TransactionSql) {
  const rows = await sql<{ id: string }[]>`
    select id from slots union all select id from reservations union all select id from shops`;
  return new Set(rows.map((row) => row.id));
}

describeDb('샘플 더 넣기', () => {
  it('시드를 하나도 지우지 않고 더하고, 다시 실행하면 겹치는 매물과 예약을 넣지 않는다', async () => {
    await withRollbackSql(async (sql) => {
      const userIds = Object.fromEntries(ACCOUNTS.map((a) => [a.key, crypto.randomUUID()]));
      await sql`insert into auth.users ${sql(ACCOUNTS.map((a) => ({ id: userIds[a.key], email: a.email })))}`;
      await seedDevData(sql, { now: NOW, userIds });
      const seeded = await readIds(sql);

      const options = { now: NOW, userIds, adminId: userIds['admin-a'], days: 6 };
      const first = await addMoreSamples(sql, options);
      expect(first.shops).toBe(4);
      expect(first.reservations).toBeGreaterThan(50);
      expect(first.slots).toBeGreaterThan(50);
      expect(first.windows).toBeGreaterThan(5);
      const added = await readIds(sql);
      expect([...seeded].filter((id) => !added.has(id))).toEqual([]);

      // 매물이 하나도 없는 화면을 보는 샵(시흥시 L)은 그대로 비어 있다
      const [empty] = await sql<{ count: number }[]>`
        select count(*)::int as count from slots s join shops sh on sh.id = s.shop_id join owners o on o.id = sh.owner_id
        where o.user_id = ${userIds['owner-l']}`;
      expect(empty.count).toBe(0);

      expect(await addMoreSamples(sql, options)).toEqual({
        shops: 0,
        reservations: 0,
        slots: 0,
        windows: 0,
      });
      expect((await readIds(sql)).size).toBe(added.size);
    });
  });
});
