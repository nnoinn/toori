// 예약 리마인드가 알림함과 푸시까지 이어지는지 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다 (NOTI-32, #1023 서-18).
// 어떤 예약을 고르는지는 reminder-store.db.test.ts가 본다. 매물 시각은 2026-11-01 한국 시간이다(tests/db/fixtures.ts).
// 기댓값의 근거: 기술 가이드 7장 '알림은 받을 사람 모두에게', NOTI-01(때가 지난 리마인드는 오지 않는다)

import { count, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeEach, expect, it, vi } from 'vitest';

import {
  customers,
  designers,
  menus,
  notifications,
  orders,
  pushSubscriptions,
  reservations,
  slots,
} from '@/db/schema';
import { PUSH_QUEUE_BATCH } from '@/server/policy/notifications';

import {
  createTestShop,
  createTestUsers,
  testSlot,
  type TestShop,
} from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../tests/db/test-db';

const push = vi.hoisted(() => ({ sent: [] as string[] }));
vi.mock('./send-web-push', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./send-web-push')>()),
  sendWebPush: async (target: { endpoint: string }) => {
    push.sent.push(target.endpoint);
    return 'sent';
  },
}));

const { sendDueReminders } = await import('./reminders');
const { countQueuedPushes, queueNotifications } = await import('./push-queue-store');

type Db = Parameters<typeof sendDueReminders>[0];
const asDb = (tx: TestTx) => tx as unknown as Db;

const at = (time: string) => new Date(`2026-11-01T${time}:00+09:00`);
const endpointOf = (userId: string) => `https://push.test/${userId}`;
/** 처음 n번만 시간이 남아 있다 */
const turns = (n: number) => () => (n -= 1) >= 0;

/** 같은 시각에 시작하는 예정 예약을 고객마다 하나씩, 한꺼번에 만든다. 고객의 user id를 돌려준다 */
async function bookMany(
  tx: TestTx,
  shop: TestShop,
  count: number,
  start: string,
  end: string,
): Promise<string[]> {
  const userIds = await createTestUsers(tx, count);
  const people = await tx
    .insert(customers)
    .values(userIds.map((userId) => ({ userId, name: '테스트 고객', nickname: '테스트 고객' })))
    .returning();
  // 같은 샵의 같은 시간 예약은 서비스와 디자이너가 달라야 해서 예약 수만큼 만든다(S-110)
  const staff = await tx
    .insert(designers)
    .values(
      userIds.map((_, i) => ({
        shopId: shop.shopId,
        name: `디자이너 ${start} ${i}`,
        sortOrder: i,
      })),
    )
    .returning();
  const services = await tx
    .insert(menus)
    .values(
      userIds.map((_, i) => ({
        shopId: shop.shopId,
        serviceType: 'cut',
        name: `커트 ${start} ${i}`,
        listPrice: 20_000,
        durationMinutes: 60,
        sortOrder: i,
      })),
    )
    .returning();
  const madeSlots = await tx
    .insert(slots)
    .values(
      services.map((menu, i) =>
        testSlot({ ...shop, menuId: menu.id }, start, end, {
          status: 'reserved',
          designerName: staff[i].name,
          designerId: staff[i].id,
        }),
      ),
    )
    .returning();
  const madeOrders = await tx
    .insert(orders)
    .values(
      madeSlots.map((slot, i) => ({
        paymentId: `test_${crypto.randomUUID()}`,
        slotId: slot.id,
        customerId: people[i].id,
        salePrice: slot.salePrice,
        amount: slot.salePrice,
        refundPolicyVersion: 'test',
        refundPolicyAgreedAt: at('09:00'),
        status: 'confirmed',
        paidAt: at('09:00'),
      })),
    )
    .returning();
  await tx.insert(reservations).values(
    madeOrders.map((order, i) => ({
      code: `T${crypto.randomUUID().slice(0, 12)}`,
      slotId: order.slotId!,
      orderId: order.id,
      customerId: people[i].id,
      status: 'confirmed',
      createdAt: at('09:00'),
    })),
  );
  return people.map((person) => person.userId!);
}

async function turnOnPush(tx: TestTx, userIds: string[]) {
  await tx.insert(pushSubscriptions).values(
    userIds.map((userId) => ({
      userId,
      accountType: 'customer',
      endpoint: endpointOf(userId),
      p256dh: 'p',
      auth: 'a',
    })),
  );
}

beforeEach(() => {
  push.sent = [];
});

describeDb('예약 리마인드 보내기 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('같은 시각 예약이 600건을 넘어도 모두의 알림함에 한 번씩 넣고, 남은 푸시는 다음 차례가 이어서 보낸다', async () => {
    await withRollback(async (tx) => {
      const db = asDb(tx);
      const shop = await createTestShop(tx, { status: 'approved' });
      const userIds = await bookMany(tx, shop, 601, '13:30', '14:30');
      const withPush = userIds.slice(0, PUSH_QUEUE_BATCH + 50);
      await turnOnPush(tx, withPush);

      // 알림함에 두 묶음(500 + 101)을 넣고 푸시를 한 묶음 보낸 뒤 시간이 다 된다
      expect(await sendDueReminders(db, at('13:15'), { hasTime: turns(3) })).toEqual({
        due: 601,
        failed: 0,
        left: 0,
        pushSent: PUSH_QUEUE_BATCH,
        pushFailed: 0,
        pushLeft: 50,
      });
      const [saved] = await tx
        .select({ n: count() })
        .from(notifications)
        .where(inArray(notifications.userId, userIds));
      expect(saved.n).toBe(601);

      expect(await sendDueReminders(db, at('13:20'))).toEqual({
        due: 0,
        failed: 0,
        left: 0,
        pushSent: 50,
        pushFailed: 0,
        pushLeft: 0,
      });
      expect(push.sent.toSorted()).toEqual(withPush.map(endpointOf).toSorted());
    });
  });

  it('다른 푸시가 먼저 밀려 있어도 리마인드부터, 그중 때가 가까운 것부터 보낸다', async () => {
    await withRollback(async (tx) => {
      const db = asDb(tx);
      const shop = await createTestShop(tx, { status: 'approved' });
      const [other] = await createTestUsers(tx, 1);
      const [twoHours] = await bookMany(tx, shop, 1, '15:00', '16:00');
      await turnOnPush(tx, [other, twoHours]);
      await queueNotifications(tx, {
        accountType: 'customer',
        event: 'test.queue',
        ad: false,
        items: [
          { userId: other, dedupeKey: 'test.queue:1', title: '제목', body: '본문', url: '/home' },
        ],
      });
      // 2시간 전 리마인드는 앞 차례에 알림함에만 넣어 두고, 15분 전 리마인드는 이번에 넣는다
      expect(await sendDueReminders(db, at('13:10'), { hasTime: turns(1) })).toMatchObject({
        due: 1,
        pushSent: 0,
        pushLeft: 1,
      });
      // 한 트랜잭션 안에서는 저장 시각이 모두 같아서, 앞 차례에 넣은 것을 5분 앞으로 옮긴다
      await tx
        .update(notifications)
        .set({ createdAt: sql`${notifications.createdAt} - interval '5 minutes'` })
        .where(inArray(notifications.userId, [other, twoHours]));
      const [soon] = await bookMany(tx, shop, 1, '13:30', '14:30');
      await turnOnPush(tx, [soon]);
      expect(await sendDueReminders(db, at('13:15'))).toMatchObject({ due: 1, pushSent: 2 });
      expect(push.sent).toEqual([soon, twoHours].map(endpointOf));
      expect(await countQueuedPushes(db, at('13:15'))).toBe(1);
      expect(await countQueuedPushes(db, at('13:15'), { expiringOnly: true })).toBe(0);
    });
  });

  it('푸시 차례를 기다리는 사이에 다음 리마인드 때가 되면 앞 리마인드의 푸시는 보내지 않는다. 알림함에는 있다', async () => {
    await withRollback(async (tx) => {
      const db = asDb(tx);
      const shop = await createTestShop(tx, { status: 'approved' });
      const [userId] = await bookMany(tx, shop, 1, '15:00', '16:00');
      await turnOnPush(tx, [userId]);
      await sendDueReminders(db, at('13:00'), { hasTime: turns(1) });

      expect(await sendDueReminders(db, at('14:45'))).toMatchObject({
        due: 1,
        pushSent: 1,
        pushFailed: 1,
        pushLeft: 0,
      });
      expect(push.sent).toEqual([endpointOf(userId)]);
      const rows = await tx
        .select()
        .from(notifications)
        .where(inArray(notifications.userId, [userId]));
      expect(
        new Map(
          rows.map((row) => [(row.payload as { title: string }).title, [row.status, row.error]]),
        ),
      ).toEqual(
        new Map([
          ['예약 2시간 전이에요', ['failed', 'too_late']],
          ['예약 15분 전이에요', ['sent', null]],
        ]),
      );
      expect(
        rows.map((row) => (row.payload as { expiresAt: string }).expiresAt).toSorted(),
      ).toEqual([at('14:45'), at('15:00')].map((time) => time.toISOString()));
    });
  });
});
