// 서버 DB 접속(src/db/index.ts의 createDb, getDb()와 같은 설정)으로 실제 트랜잭션을 열어 본다(#538).
// 설정값만 보는 index.test.ts로는 트랜잭션이 모두 실패하던 것(UNSAFE_TRANSACTION)을 잡지 못했다.
// 다른 DB 테스트는 tests/db/test-db.ts의 따로 만든 접속을 써서, 앱이 쓰는 접속은 여기서만 본다.

import { sql } from 'drizzle-orm';
import { date, jsonb, pgTable, timestamp } from 'drizzle-orm/pg-core';
import { afterAll, expect, it } from 'vitest';

import { describeDb } from '../../tests/db/test-db';

import { createDb } from './index';

/** 트랜잭션 안에서 만들고 커밋 때 지우는 임시 표(#699). 앱 표를 건드리지 않고 jsonb·시각·날짜 칸을 써 본다 */
const probe = pgTable('connection_probe', {
  list: jsonb().$type<string[]>(),
  at: timestamp({ withTimezone: true }),
  day: date({ mode: 'string' }),
});

describeDb('서버 DB 접속의 트랜잭션 (실제 DB)', () => {
  const url = process.env.TEST_DATABASE_URL;
  // postgres.js는 첫 조회 때 접속한다. 주소가 없으면(건너뛸 때) 만들지 않는다
  const db = url ? createDb(url) : null;

  afterAll(async () => {
    await db?.$client.end();
    await db?.$transactionClient.end();
  });

  it('트랜잭션을 열고 커밋한다(max_pipeline 0인 접속만 쓰면 UNSAFE_TRANSACTION으로 실패했다)', async () => {
    const rows = await db!.transaction(async (tx) => tx.execute(sql`select 1 as one`));
    expect(Array.from(rows)).toEqual([{ one: 1 }]);
  });

  it('트랜잭션 안에서 오류가 나면 되돌리고, 그 뒤 트랜잭션도 열린다', async () => {
    await expect(
      db!.transaction(async (tx) => {
        await tx.execute(sql`select 1`);
        throw new Error('되돌리기 확인');
      }),
    ).rejects.toThrow('되돌리기 확인');
    const rows = await db!.transaction(async (tx) => tx.execute(sql`select 2 as two`));
    expect(Array.from(rows)).toEqual([{ two: 2 }]);
  });

  it('트랜잭션 밖 조회는 조회용 접속으로 보낸다', async () => {
    const rows = await db!.execute(sql`select 3 as three`);
    expect(Array.from(rows)).toEqual([{ three: 3 }]);
  });

  it('트랜잭션 안에서도 jsonb 목록을 목록으로 저장하고 읽는다(트랜잭션 접속이 한 번 더 글자로 감싸 "[]"로 저장했다, #699)', async () => {
    const result = await db!.transaction(async (tx) => {
      await tx.execute(
        sql`create temp table connection_probe (list jsonb, at timestamptz, day date) on commit drop`,
      );
      await tx.insert(probe).values([
        { list: ['커트', '펌'], at: new Date('2026-11-01T01:00:00Z'), day: '2026-11-01' },
        { list: [], at: null, day: null },
      ]);
      const kinds = await tx.execute(
        sql`select jsonb_typeof(list) as kind from connection_probe order by kind`,
      );
      const rows = await tx.select().from(probe);
      return { kinds: Array.from(kinds), rows };
    });
    expect(result.kinds).toEqual([{ kind: 'array' }, { kind: 'array' }]);
    expect(result.rows).toEqual([
      { list: ['커트', '펌'], at: new Date('2026-11-01T01:00:00Z'), day: '2026-11-01' },
      { list: [], at: null, day: null },
    ]);
  });

  it('날짜·시각·json 값을 트랜잭션 안과 밖에서 같은 모양으로 읽는다(#699)', async () => {
    const query = sql`select '2026-11-01T01:00:00Z'::timestamptz as at, '2026-11-01'::date as day,
      '["커트"]'::jsonb as list`;
    const outside = Array.from(await db!.execute(query));
    const inside = Array.from(await db!.transaction(async (tx) => tx.execute(query)));
    expect(inside).toEqual(outside);
  });
});
