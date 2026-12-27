// 차례를 기다리는 푸시를 찾을 때 DB가 notifications_push_queue_idx(0047, #1113)를 쓰는지 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인
// 인덱스 조건의 'queued:%'가 코드의 QUEUED_PREFIX와 달라지거나 조회 조건이 바뀌면, 오류 없이 표 전체를 읽어서 느려지기만 한다.
// 그래서 글자를 비교하지 않고, 코드가 실제로 보내는 조회를 그대로 DB에 물어 이 인덱스로 찾을 수 있는지 본다

import { afterAll, beforeAll, expect, it, vi } from 'vitest';

import { type CommittedDb, connectCommittedDb, describeDb } from '../../../tests/db/test-db';
import { claimQueuedPushes, countQueuedPushes } from './push-queue-store';

type Db = Parameters<typeof countQueuedPushes>[0] & Parameters<typeof claimQueuedPushes>[0];

describeDb('차례를 기다리는 푸시 인덱스 (실제 DB)', () => {
  let committed: CommittedDb;
  let db: Db;

  beforeAll(() => {
    committed = connectCommittedDb();
    db = committed as unknown as Db;
  });

  afterAll(() => committed?.$client.end());

  /** run이 알림을 찾으려고 보낸 조회를 DB가 어떻게 찾는지. 줄이 적어도 인덱스를 고르게, 표 전체 읽기와 정렬은 피하게 한다 */
  async function planOf(run: () => Promise<unknown>): Promise<string> {
    const sent = vi.spyOn(committed.$client, 'unsafe');
    await run();
    const found = sent.mock.calls.filter(([query]) => query.includes('from "notifications"'));
    sent.mockRestore();
    expect(found).toHaveLength(1);
    const [[query, params]] = found;
    const rows = await committed.$client.begin(async (sql) => {
      await sql`set local enable_seqscan = off`;
      await sql`set local enable_bitmapscan = off`;
      await sql`set local enable_sort = off`;
      return sql.unsafe(`explain ${query}`, params);
    });
    return rows.map((row) => row['QUERY PLAN']).join('\n');
  }

  it('기다리는 수를 셀 때 이 인덱스로 찾는다', async () => {
    const plan = await planOf(() => countQueuedPushes(db, new Date()));
    expect(plan).toContain('notifications_push_queue_idx');
  });

  // limit 0이라 줄을 꺼내거나 잠그지 않는다. DB가 고르는 방법은 같다. 보낸 조회를 볼 수 있게 트랜잭션은 열지 않는다
  it.each([true, false])(
    '꺼낼 때 이 인덱스로 찾고, 먼저 저장한 순서로 읽어 따로 정렬하지 않는다 (광고성도 꺼내기: %s)',
    async (ads) => {
      const direct = { transaction: (run: (tx: Db) => unknown) => run(db) } as unknown as Db;
      const input = { now: new Date(), limit: 0, ads };
      const plan = await planOf(() => claimQueuedPushes(direct, input));
      expect(plan).toContain('notifications_push_queue_idx');
      expect(plan).not.toContain('Sort');
    },
  );
});
