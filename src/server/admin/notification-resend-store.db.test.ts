// 운영자 알림 다시 보내기(#373 ⑤)의 저장을 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// 보내지 못함·기기 없음만 한 번 자리를 잡고(두 운영자가 동시에 눌러도 한 번만 보낸다), 못 받으면 failed로 남는지 본다.

import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import type { getDb } from '@/db';
import { notifications } from '@/db/schema';
import { claimQueuedPushes } from '@/server/notifications/push-queue-store';
import { queuedMark, sendingMark } from '@/server/notifications/push-sending';
import { markPushSent } from '@/server/notifications/push-sending-store';

import { createTestUser } from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, withRollback } from '../../../tests/db/test-db';
import {
  claimNotificationResend,
  markResendFailed,
  readResendNotification,
} from './notification-resend-store';

type Tx = Parameters<Parameters<typeof withRollback>[0]>[0];
type Db = ReturnType<typeof getDb>;

const NOW = new Date('2026-12-25T15:00:00+09:00');
let seq = 0;

async function addNotification(tx: Tx, userId: string, status: string): Promise<string> {
  seq += 1;
  const [row] = await tx
    .insert(notifications)
    .values({
      userId,
      accountType: 'customer',
      event: 'test.resend',
      channel: 'web_push',
      dedupeKey: `test:resend:${userId}:${seq}`,
      payload: { title: '예약이 확정됐어요', body: '내용', url: '/reservations' },
      status,
      error: status === 'failed' ? 'failed' : null,
    })
    .returning({ id: notifications.id });
  return row.id;
}

describeDb('알림 다시 보내기 저장 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('보내지 못함·기기 없음인 알림만 한 번 자리를 잡고(보내는 중 표시), 이미 보낸 알림은 잡지 않는다. 받은 뒤에만 sent가 된다', async () => {
    await withRollback(async (tx) => {
      const db = tx as unknown as Db;
      const userId = await createTestUser(tx);
      const failed = await addNotification(tx, userId, 'failed');
      const noDevice = await addNotification(tx, userId, 'no_device');
      const sent = await addNotification(tx, userId, 'sent');
      const stateOf = async (id: string) => {
        const [row] = await tx
          .select({ status: notifications.status, error: notifications.error })
          .from(notifications)
          .where(eq(notifications.id, id));
        return row;
      };

      expect(await claimNotificationResend(db, failed, NOW)).toBe(true);
      expect(await claimNotificationResend(db, failed, NOW)).toBe(false);
      expect(await claimNotificationResend(db, noDevice, NOW)).toBe(true);
      expect(await claimNotificationResend(db, sent, NOW)).toBe(false);
      expect(await stateOf(noDevice)).toEqual({ status: 'failed', error: sendingMark(NOW) });
      expect(await readResendNotification(db, failed)).toMatchObject({
        status: 'failed',
        userId,
        accountType: 'customer',
        payload: { title: '예약이 확정됐어요' },
      });
      await markPushSent(db, failed);
      expect(await stateOf(failed)).toEqual({ status: 'sent', error: null });
      // 다른 알림은 그대로다
      expect(await stateOf(noDevice)).toMatchObject({ status: 'failed' });
    });
  });

  it('보내기 시작하고 10분이 되기 전에는 다시 보낼 수 없고, 10분이 지나도 결과가 없으면 다시 보낼 수 있다(#1023 서-12)', async () => {
    await withRollback(async (tx) => {
      const db = tx as unknown as Db;
      const id = await addNotification(tx, await createTestUser(tx), 'failed');
      expect(await claimNotificationResend(db, id, NOW)).toBe(true);
      const after = (ms: number) => new Date(NOW.getTime() + ms);
      expect(await claimNotificationResend(db, id, after(10 * 60_000 - 1))).toBe(false);
      expect(await claimNotificationResend(db, id, after(10 * 60_000))).toBe(true);
    });
  });

  it('푸시 차례를 기다리는 알림은 다시 보낼 수 없고, 1시간이 지나 다시 보내면 차례에서 빠져 두 번 가지 않는다(#1023 서-18)', async () => {
    await withRollback(async (tx) => {
      const db = tx as unknown as Db;
      const userId = await createTestUser(tx);
      const id = await addNotification(tx, userId, 'failed');
      const untouched = await addNotification(tx, userId, 'failed');
      await tx
        .update(notifications)
        .set({ error: queuedMark(NOW), createdAt: NOW })
        .where(eq(notifications.userId, userId));
      const after = (ms: number) => new Date(NOW.getTime() + ms);
      const late = after(60 * 60_000);
      expect(await claimNotificationResend(db, id, after(60 * 60_000 - 1))).toBe(false);
      expect(await claimNotificationResend(db, id, late)).toBe(true);
      const queued = await claimQueuedPushes(db, { now: late, limit: 1000, ads: true });
      const mine = queued.filter((row) => row.userId === userId).map((row) => row.id);
      expect(mine).toEqual([untouched]);
    });
  });

  it('한 기기도 받지 못하면 failed와 기기마다 결과를 남기고, 없는 알림은 null이다', async () => {
    await withRollback(async (tx) => {
      const db = tx as unknown as Db;
      const userId = await createTestUser(tx);
      const id = await addNotification(tx, userId, 'no_device');
      await claimNotificationResend(db, id, NOW);
      await markResendFailed(db, id, 'expired,failed');
      expect(await readResendNotification(db, id)).toMatchObject({ status: 'failed' });
      const [row] = await tx
        .select({ error: notifications.error })
        .from(notifications)
        .where(eq(notifications.id, id));
      expect(row.error).toBe('expired,failed');
      expect(await readResendNotification(db, crypto.randomUUID())).toBeNull();
    });
  });
});
