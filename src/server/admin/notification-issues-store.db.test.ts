// 운영자 '알림' 메뉴의 목록 탭에 적는 건수(#373 ⑤, #1075 ⑥)를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// 알림함 기간 안의 보내지 못함·기기 없음만 종류마다 세는지 본다.

import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import type { getDb } from '@/db';
import { notifications } from '@/db/schema';
import { queuedMark, sendingMark } from '@/server/notifications/push-sending';

import { createTestUser } from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, withRollback } from '../../../tests/db/test-db';
import { countNotificationIssues } from './notification-issues-store';

type Tx = Parameters<Parameters<typeof withRollback>[0]>[0];
type Db = ReturnType<typeof getDb>;

/** 11/16 12:00(한국 시간) */
const NOW = new Date('2026-11-16T03:00:00.000Z');
const MINUTE = 60_000;

let seq = 0;

async function addNotification(
  tx: Tx,
  input: { userId: string; status: string; minutesAgo: number; title: string },
): Promise<string> {
  seq += 1;
  const [row] = await tx
    .insert(notifications)
    .values({
      userId: input.userId,
      accountType: 'customer',
      event: 'test.bell',
      channel: 'web_push',
      dedupeKey: `test:bell:${input.userId}:${seq}`,
      payload: { title: input.title, body: '내용', url: '/' },
      status: input.status,
      createdAt: new Date(NOW.getTime() - input.minutesAgo * MINUTE),
    })
    .returning({ id: notifications.id });
  return row.id;
}

describeDb('운영자 알림 목록의 건수 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('알림함 기간 안의 보내지 못함·기기 없음만 종류마다 센다', async () => {
    await withRollback(async (tx) => {
      const db = tx as unknown as Db;
      const userId = await createTestUser(tx);
      const before = await countNotificationIssues(db, NOW);
      const add = (status: string, minutesAgo: number) =>
        addNotification(tx, { userId, status, minutesAgo, title: '알림' });
      await add('failed', 1);
      await add('failed', 89 * 24 * 60);
      await add('no_device', 2);
      // 보낸 알림과 알림함 기간이 지난 알림은 세지 않는다
      await add('sent', 0);
      await add('failed', 91 * 24 * 60);
      await add('no_device', 91 * 24 * 60);

      const after = await countNotificationIssues(db, NOW);
      expect(after.failed - before.failed).toBe(2);
      expect(after.no_device - before.no_device).toBe(1);
    });
  });

  it('지금 보내는 중인 알림은 세지 않고, 10분이 지나도 결과가 없으면 보내지 못함에 넣는다(#1023 서-12)', async () => {
    await withRollback(async (tx) => {
      const db = tx as unknown as Db;
      const userId = await createTestUser(tx);
      const before = await countNotificationIssues(db, NOW);
      const add = async (startedMsAgo: number, title: string) => {
        const id = await addNotification(tx, { userId, status: 'failed', minutesAgo: 1, title });
        await tx
          .update(notifications)
          .set({ error: sendingMark(new Date(NOW.getTime() - startedMsAgo)) })
          .where(eq(notifications.id, id));
        return id;
      };
      await add(10 * MINUTE - 1, '보내는 중');
      expect((await countNotificationIssues(db, NOW)).failed - before.failed).toBe(0);
      await add(10 * MINUTE, '보내다 멈춤');
      expect((await countNotificationIssues(db, NOW)).failed - before.failed).toBe(1);
    });
  });

  it('푸시 차례를 기다리는 알림은 세지 않고, 1시간이 지나도 보내지 못했으면 보내지 못함에 넣는다(#1023 서-18)', async () => {
    await withRollback(async (tx) => {
      const db = tx as unknown as Db;
      const userId = await createTestUser(tx);
      const before = await countNotificationIssues(db, NOW);
      const add = async (queuedMsAgo: number, title: string) => {
        const id = await addNotification(tx, { userId, status: 'failed', minutesAgo: 1, title });
        await tx
          .update(notifications)
          .set({ error: queuedMark(new Date(NOW.getTime() - queuedMsAgo)) })
          .where(eq(notifications.id, id));
        return id;
      };
      await add(60 * MINUTE - 1, '차례를 기다리는 중');
      expect((await countNotificationIssues(db, NOW)).failed - before.failed).toBe(0);
      await add(60 * MINUTE, '밀림');
      expect((await countNotificationIssues(db, NOW)).failed - before.failed).toBe(1);
    });
  });
});
