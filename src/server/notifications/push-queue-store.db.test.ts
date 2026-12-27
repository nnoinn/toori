// 여러 사람에게 보내는 알림의 저장·꺼내기·끝내기를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다 (NOTI-23, #1023 서-18).
// 기댓값의 근거: 기술 가이드 7장 '알림은 받을 사람 모두에게'(사람 수로 자르지 않고, 다 못 보내면 이어서 보내고, 두 번 보내지 않는다)

import { eq, inArray } from 'drizzle-orm';
import { afterAll, beforeEach, expect, it, vi } from 'vitest';

import { notifications, pushSubscriptions } from '@/db/schema';
import { NOTIFICATION_SAVE_CHUNK, PUSH_QUEUE_BATCH } from '@/server/policy/notifications';

import { createTestUser, createTestUsers } from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../tests/db/test-db';

const push = vi.hoisted(() => ({ sent: [] as string[], result: 'sent' }));
vi.mock('./send-web-push', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./send-web-push')>()),
  sendWebPush: async (target: { endpoint: string }) => {
    push.sent.push(target.endpoint);
    return push.result;
  },
}));

const { drainPushQueue } = await import('./push-queue');
const {
  claimQueuedPushes,
  closeQuietPushes,
  countQueuedPushes,
  markPushOutcomes,
  queueNotifications,
} = await import('./push-queue-store');

type Db = Parameters<typeof drainPushQueue>[0];
const asDb = (tx: TestTx) => tx as unknown as Db;

const HOUR = 60 * 60_000;
const EVENT = 'test.queue';

const endpointOf = (userId: string) => `https://push.test/${userId}`;

async function turnOnPush(tx: TestTx, userIds: string[], accountType = 'customer') {
  await tx.insert(pushSubscriptions).values(
    userIds.map((userId) => ({
      userId,
      accountType,
      endpoint: endpointOf(userId),
      p256dh: 'p',
      auth: 'a',
    })),
  );
}

function items(userIds: string[], key: string) {
  return userIds.map((userId) => ({
    userId,
    dedupeKey: `${EVENT}:${key}:${userId}`,
    title: '제목',
    body: '본문',
    url: '/home',
  }));
}

function queue(tx: TestTx, userIds: string[], input: { ad?: boolean; key?: string } = {}) {
  return queueNotifications(tx, {
    accountType: 'customer',
    event: EVENT,
    ad: input.ad ?? false,
    items: items(userIds, input.key ?? 'a'),
  });
}

async function rowsOf(tx: TestTx, userIds: string[]) {
  return tx.select().from(notifications).where(inArray(notifications.userId, userIds));
}

/** 한낮(한국 시간 14시)인 오늘. 저장 시각은 DB의 지금이라 날짜를 고정하지 않는다 */
function noonToday(): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 5));
}

beforeEach(() => {
  push.sent = [];
  push.result = 'sent';
});

describeDb('여러 사람에게 보내는 알림 저장과 푸시 차례 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('푸시를 켜 둔 사람은 차례를 기다리게 적고 나머지는 알림함에만 넣는다. 같은 알림을 다시 넣지 않는다', async () => {
    await withRollback(async (tx) => {
      const [on, off, ownerOnly] = await createTestUsers(tx, 3);
      await turnOnPush(tx, [on]);
      await turnOnPush(tx, [ownerOnly], 'owner');
      expect(await queue(tx, [on, off, ownerOnly], { ad: true })).toEqual({ saved: 3, queued: 1 });

      const saved = new Map((await rowsOf(tx, [on, off, ownerOnly])).map((r) => [r.userId, r]));
      expect(saved.get(on)).toMatchObject({
        accountType: 'customer',
        event: EVENT,
        dedupeKey: `${EVENT}:a:${on}`,
        channel: 'web_push',
        payload: { title: '제목', body: '본문', url: '/home', ad: true },
        status: 'failed',
        error: expect.stringMatching(/^queued:\d{4}-/),
        readAt: null,
      });
      for (const userId of [off, ownerOnly]) {
        expect(saved.get(userId)).toMatchObject({ status: 'no_device', error: null });
      }

      expect(await queue(tx, [on, off], { ad: true })).toEqual({ saved: 0, queued: 0 });
      const another = await createTestUser(tx);
      expect(await queue(tx, [on, another], { ad: true })).toEqual({ saved: 1, queued: 0 });
      expect(await queue(tx, [])).toEqual({ saved: 0, queued: 0 });
      await queue(tx, [on], { key: 'info' });
      const info = (await rowsOf(tx, [on])).find((row) => row.dedupeKey === `${EVENT}:info:${on}`);
      expect(info?.payload).toEqual({ title: '제목', body: '본문', url: '/home' });
    });
  });

  it('2,000명이 넘어도 묶음으로 나눠 모두 저장하고, 시간이 다 되면 다음에 이어서 한 사람에게 한 번씩 보낸다', async () => {
    await withRollback(async (tx) => {
      const db = asDb(tx);
      const count = NOTIFICATION_SAVE_CHUNK * 4 + 1;
      const userIds = await createTestUsers(tx, count);
      const withPush = userIds.slice(0, PUSH_QUEUE_BATCH * 2 + 1);
      await turnOnPush(tx, withPush);
      expect(await queue(tx, userIds)).toEqual({ saved: count, queued: withPush.length });
      expect(await rowsOf(tx, userIds)).toHaveLength(count);

      const now = noonToday();
      let turns = 0;
      const once = { hasTime: () => (turns += 1) <= 1 };
      expect(await drainPushQueue(db, now, once)).toEqual({
        sent: PUSH_QUEUE_BATCH,
        failed: 0,
        quiet: 0,
        left: PUSH_QUEUE_BATCH + 1,
      });
      expect(await drainPushQueue(db, now, { hasTime: () => true })).toEqual({
        sent: PUSH_QUEUE_BATCH + 1,
        failed: 0,
        quiet: 0,
        left: 0,
      });
      expect(push.sent.toSorted()).toEqual(withPush.map(endpointOf).toSorted());
      const statuses = (await rowsOf(tx, withPush)).map((row) => [row.status, row.error]);
      expect(statuses.every(([status, error]) => status === 'sent' && error === null)).toBe(true);
    });
  });

  it('먼저 저장한 것부터 꺼내 보내는 중으로 적고, 꺼낸 것은 다시 꺼내지 않는다. 24시간이 지난 것은 꺼내지 않는다', async () => {
    await withRollback(async (tx) => {
      const db = asDb(tx);
      const [first, second, old] = await createTestUsers(tx, 3);
      await turnOnPush(tx, [first, second, old]);
      await queue(tx, [second, first, old]);
      const now = noonToday();
      const at = (userId: string, hoursAgo: number) =>
        tx
          .update(notifications)
          .set({ createdAt: new Date(now.getTime() - hoursAgo * HOUR) })
          .where(eq(notifications.userId, userId));
      await at(first, 23.9);
      await at(second, 1);
      await at(old, 24);
      expect(await countQueuedPushes(db, now)).toBe(2);

      const claim = (limit: number) => claimQueuedPushes(db, { now, limit, ads: true });
      expect((await claim(1)).map((row) => row.userId)).toEqual([first]);
      const [claimed] = await rowsOf(tx, [first]);
      expect(claimed).toMatchObject({ status: 'failed', error: `sending:${now.toISOString()}` });
      expect((await claim(10)).map((row) => row.userId)).toEqual([second]);
      expect(await claim(10)).toEqual([]);
      expect(await countQueuedPushes(db, now)).toBe(0);
    });
  });

  it('밤에는 광고성을 꺼내지 않고 까닭을 적어 끝낸다. 정보성은 꺼낸다', async () => {
    await withRollback(async (tx) => {
      const db = asDb(tx);
      const [adUser, infoUser, waitingInfoUser] = await createTestUsers(tx, 3);
      await turnOnPush(tx, [adUser, infoUser, waitingInfoUser]);
      await queue(tx, [adUser], { ad: true });
      await queue(tx, [infoUser]);
      const now = noonToday();
      const claimed = await claimQueuedPushes(db, { now, limit: 10, ads: false });
      expect(claimed.map((row) => row.userId)).toEqual([infoUser]);

      // 아직 차례를 기다리는 정보성은 끝내지 않는다
      await queue(tx, [waitingInfoUser]);
      expect(await closeQuietPushes(db, now)).toBe(1);
      expect(await closeQuietPushes(db, now)).toBe(0);
      const rest = await claimQueuedPushes(db, { now, limit: 10, ads: true });
      expect(rest.map((row) => row.userId)).toEqual([waitingInfoUser]);
      const [ad] = await rowsOf(tx, [adUser]);
      expect(ad).toMatchObject({ status: 'failed', error: 'quiet_hours' });
      const [info] = await rowsOf(tx, [infoUser]);
      expect(info.error).toMatch(/^sending:/);
    });
  });

  it('받은 사람은 sent, 받지 못한 사람은 까닭을 남긴다. 그 사이 푸시를 끈 사람에게는 보내지 않는다', async () => {
    await withRollback(async (tx) => {
      const db = asDb(tx);
      const [a, b, c] = await createTestUsers(tx, 3);
      await turnOnPush(tx, [a, b, c]);
      await queue(tx, [a, b, c]);
      const now = noonToday();
      const ids = new Map((await rowsOf(tx, [a, b, c])).map((row) => [row.userId, row.id]));
      await markPushOutcomes(db, [
        { id: ids.get(a)!, result: 'sent' },
        { id: ids.get(b)!, result: 'expired,failed' },
      ]);
      await tx.delete(pushSubscriptions).where(eq(pushSubscriptions.userId, c));
      expect(await drainPushQueue(db, now, { hasTime: () => true })).toEqual({
        sent: 0,
        failed: 1,
        quiet: 0,
        left: 0,
      });
      expect(push.sent).toEqual([]);
      const saved = new Map(
        (await rowsOf(tx, [a, b, c])).map((row) => [row.userId, [row.status, row.error]]),
      );
      expect(saved).toEqual(
        new Map([
          [a, ['sent', null]],
          [b, ['failed', 'expired,failed']],
          [c, ['failed', 'no_device']],
        ]),
      );
    });
  });

  it('고객과 원장님 계정을 둘 다 켜 둔 사람은 그 알림을 받는 계정의 기기로만 간다', async () => {
    await withRollback(async (tx) => {
      const userId = await createTestUser(tx);
      await tx.insert(pushSubscriptions).values(
        ['customer', 'owner'].map((accountType) => ({
          userId,
          accountType,
          endpoint: `${endpointOf(userId)}/${accountType}`,
          p256dh: 'p',
          auth: 'a',
        })),
      );
      await queueNotifications(tx, {
        accountType: 'owner',
        event: EVENT,
        ad: false,
        items: items([userId], 'owner'),
      });
      await drainPushQueue(asDb(tx), noonToday(), { hasTime: () => true });
      expect(push.sent).toEqual([`${endpointOf(userId)}/owner`]);
    });
  });
});
