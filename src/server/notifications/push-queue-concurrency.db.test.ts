// 두 곳(알림을 보낸 서버 함수의 응답 뒤 일과 5분마다 도는 작업)이 동시에 푸시를 꺼내도 한 사람에게 한 번만 가는지
// 실제 DB(TEST_DATABASE_URL이 있을 때만)와 연결 여러 개로 확인한다 (NOTI-23, #1023 서-18).
// 연결이 둘 이상이고 데이터가 저장(커밋)돼 있어야 해서, 따로 둔 DB(connectCommittedDb)에 저장하고 끝에 지운다.

import { inArray } from 'drizzle-orm';
import { authUsers } from 'drizzle-orm/supabase';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

import { notifications, profiles, pushSubscriptions } from '@/db/schema';
import { PUSH_QUEUE_BATCH } from '@/server/policy/notifications';

import { createTestUsers } from '../../../tests/db/fixtures';
import { type CommittedDb, connectCommittedDb, describeDb } from '../../../tests/db/test-db';

const push = vi.hoisted(() => ({ sent: [] as string[] }));
vi.mock('./send-web-push', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./send-web-push')>()),
  sendWebPush: async (target: { endpoint: string }) => {
    push.sent.push(target.endpoint);
    await new Promise((resolve) => setTimeout(resolve, 5));
    return 'sent';
  },
}));

const { drainPushQueue } = await import('./push-queue');
const { claimQueuedPushes, queueNotifications } = await import('./push-queue-store');

type Db = Parameters<typeof drainPushQueue>[0];

describeDb('푸시를 동시에 꺼낼 때 (실제 DB, 연결 여러 개)', () => {
  let committed: CommittedDb;
  let db: Db;
  let userIds: string[] = [];

  beforeAll(async () => {
    // 잠금을 끝없이 기다리면 3초 뒤 실패시킨다(테스트가 멈추지 않게)
    committed = connectCommittedDb({ lock_timeout: 3000 });
    db = committed as unknown as Db;
    userIds = await committed.transaction(async (tx) => {
      const ids = await createTestUsers(tx, PUSH_QUEUE_BATCH * 4);
      await tx.insert(pushSubscriptions).values(
        ids.map((userId) => ({
          userId,
          accountType: 'customer',
          endpoint: `https://push.test/queue/${userId}`,
          p256dh: 'p',
          auth: 'a',
        })),
      );
      return ids;
    });
  });

  afterAll(async () => {
    if (!committed) return;
    if (userIds.length > 0) {
      await committed.transaction(async (tx) => {
        await tx.delete(notifications).where(inArray(notifications.userId, userIds));
        await tx.delete(pushSubscriptions).where(inArray(pushSubscriptions.userId, userIds));
        await tx.delete(profiles).where(inArray(profiles.id, userIds));
        await tx.delete(authUsers).where(inArray(authUsers.id, userIds));
      });
    }
    await committed.$client.end();
  });

  const queueAll = (key: string) =>
    queueNotifications(db, {
      accountType: 'customer',
      event: 'test.queue',
      ad: false,
      items: userIds.map((userId) => ({
        userId,
        dedupeKey: `test.queue:${key}:${userId}`,
        title: '제목',
        body: '본문',
        url: '/home',
      })),
    });

  it('한쪽이 꺼내는 중인 알림은 기다리지 않고 건너뛰어 다음 사람을 꺼낸다', async () => {
    await queueAll('locked');
    const now = new Date();
    const input = { now, limit: 10, ads: true };
    let second: string[] = [];
    const first = await committed.transaction(async (tx) => {
      const rows = await claimQueuedPushes(tx as unknown as Db, input);
      // 앞의 트랜잭션이 끝나기 전에 다른 연결로 꺼낸다
      second = (await claimQueuedPushes(db, input)).map((row) => row.id);
      return rows.map((row) => row.id);
    });
    expect(first).toHaveLength(10);
    expect(second).toHaveLength(10);
    expect(second.filter((id) => first.includes(id))).toEqual([]);
    await committed.delete(notifications).where(inArray(notifications.userId, userIds));
  });

  it('두 곳에서 동시에 보내도 모두 한 번씩만 받는다', async () => {
    expect(await queueAll('drain')).toEqual({ saved: userIds.length, queued: userIds.length });
    const drain = () => drainPushQueue(db, new Date(), { hasTime: () => true });
    const [one, two] = await Promise.all([drain(), drain()]);
    expect(one.sent + two.sent).toBe(userIds.length);
    expect(Math.min(one.sent, two.sent)).toBeGreaterThan(0);
    expect(push.sent.toSorted()).toEqual(
      userIds.map((userId) => `https://push.test/queue/${userId}`).toSorted(),
    );
    const rows = await committed
      .select({ status: notifications.status })
      .from(notifications)
      .where(inArray(notifications.userId, userIds));
    expect(rows).toHaveLength(userIds.length);
    expect(rows.every((row) => row.status === 'sent')).toBe(true);
  });
});
