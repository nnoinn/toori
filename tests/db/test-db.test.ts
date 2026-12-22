// 진짜로 저장(커밋)하는 테스트의 DB(connectCommittedDb)가 다른 테스트가 같이 쓰는 DB와 따로인지 본다.
// 같은 DB면 저장했다 지우는 순간 다른 테스트가 그 줄을 읽어 가끔 실패한다(12/22 main 검사, #960)

import { sql } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { closeTestDb, connectCommittedDb, describeDb, withRollback } from './test-db';

const DB_STATE = sql`
  select current_database() as name, (select count(*)::int from drizzle.__drizzle_migrations) as migrations
`;
type DbState = { name: string; migrations: number };

describeDb('진짜로 저장하는 테스트의 DB', () => {
  afterAll(closeTestDb);

  it('같이 쓰는 DB와 다른 DB이고, 적용된 마이그레이션은 같다', async () => {
    const db = connectCommittedDb();
    const [committed] = await db.execute<DbState>(DB_STATE);
    await db.$client.end();

    await withRollback(async (tx) => {
      const [shared] = await tx.execute<DbState>(DB_STATE);
      expect(committed.name).not.toBe(shared.name);
      expect(committed.migrations).toBe(shared.migrations);
    });
  });
});
