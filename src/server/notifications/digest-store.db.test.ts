// 새 매물 알림(slot.digest)의 고객·매물 고르기와 알림함에 넣기를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다 (C-601·C-209, W17 ②, NOTI-28).
// 매물 시각은 2026-11-01 한국 시간이다(tests/db/fixtures.ts).

import { and, eq, inArray } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import {
  customers,
  favorites,
  interestAreas,
  notifications,
  pushSubscriptions,
  slots,
  termsAgreements,
} from '@/db/schema';

import {
  createTestCustomer,
  createTestReservation,
  createTestShop,
  createTestUsers,
  testSlot,
} from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, withRollback } from '../../../tests/db/test-db';
import { sendSlotDigest } from './digest';
import {
  countDigestCustomers,
  digestDedupeKey,
  readDigestCustomers,
  readDigestInterests,
  readDigestShopSlots,
} from './digest-store';

/** 11/1 13:00(한국 시간) */
const NOW = new Date('2026-11-01T13:00:00+09:00');
const SINCE = new Date('2026-10-31T13:00:00+09:00');
const DATE_KEY = '2026-11-01';
/** 24시간 안에 게시된 매물 */
const FRESH = { publishAt: new Date('2026-11-01T09:00:00+09:00') };

type Tx = Parameters<Parameters<typeof withRollback>[0]>[0];
type Reader = Parameters<typeof readDigestCustomers>[0];
type Db = Parameters<typeof sendSlotDigest>[0];

/** 다른 샵(시드 등)과 섞이지 않게 이 샵들 것만 본다 */
const only = <T extends { shopId: string }>(rows: T[], ...shopIds: string[]) =>
  rows
    .filter((row) => shopIds.includes(row.shopId))
    .sort((a, b) => shopIds.indexOf(a.shopId) - shopIds.indexOf(b.shopId));

/** 관심 동네를 고르고 동의한 고객 n명. 고객 id 순서로 준다 */
async function areaCustomers(tx: Tx, n: number, sigunguCode: string) {
  const userIds = await createTestUsers(tx, n);
  const rows = await tx
    .insert(customers)
    .values(userIds.map((userId) => ({ userId, name: '테스트 고객', nickname: '테스트 고객' })))
    .returning({ customerId: customers.id, userId: customers.userId });
  await tx.insert(termsAgreements).values(
    userIds.map((userId) => ({
      userId,
      accountType: 'customer',
      termsType: 'interest_alert',
      version: 'test',
    })),
  );
  await tx
    .insert(interestAreas)
    .values(rows.map(({ customerId }) => ({ customerId, sigunguCode })));
  return rows.sort((a, b) => (a.customerId < b.customerId ? -1 : 1));
}

/** 동의·고객 푸시 알림 기기·관심 동네(단원구, 테스트 샵 동네)를 다 갖춘 고객 */
async function readyCustomer(tx: Tx, options: { area?: boolean } = {}) {
  const customer = await createTestCustomer(tx);
  await tx.insert(termsAgreements).values({
    userId: customer.userId,
    accountType: 'customer',
    termsType: 'interest_alert',
    version: 'test',
  });
  await tx.insert(pushSubscriptions).values({
    userId: customer.userId,
    accountType: 'customer',
    endpoint: `https://push.example/${customer.userId}`,
    p256dh: 'p',
    auth: 'a',
  });
  if (options.area !== false) {
    await tx
      .insert(interestAreas)
      .values({ customerId: customer.customerId, sigunguCode: '41273' });
  }
  return customer;
}

describeDb('새 매물 알림 고르기 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('동의·관심 동네나 찜이 있고 오늘 아직 받지 않은 고객만, 새 매물이 있는 동네나 샵에 관심이 있을 때 고른다. 푸시 알림 기기가 없어도 고른다(알림함에 남는다, #371)', async () => {
    await withRollback(async (tx) => {
      const db = tx as unknown as Reader;
      const ready = await readyCustomer(tx);
      const favoriteOnly = await readyCustomer(tx, { area: false });
      const shop = await createTestShop(tx, { status: 'approved' });
      await tx
        .insert(favorites)
        .values({ customerId: favoriteOnly.customerId, shopId: shop.shopId });
      // 관심 동네와 팔로우한 샵에 새 매물이 없는 고객
      const quietArea = await readyCustomer(tx, { area: false });
      await tx
        .insert(interestAreas)
        .values({ customerId: quietArea.customerId, sigunguCode: '41271' });
      const quietShop = await createTestShop(tx, { status: 'approved' });
      const quietFavorite = await readyCustomer(tx, { area: false });
      await tx
        .insert(favorites)
        .values({ customerId: quietFavorite.customerId, shopId: quietShop.shopId });
      const nothing = await readyCustomer(tx, { area: false });
      const withdrawn = await readyCustomer(tx);
      await tx
        .update(termsAgreements)
        .set({ withdrawnAt: NOW })
        .where(eq(termsAgreements.userId, withdrawn.userId));
      const marketingOnly = await createTestCustomer(tx);
      await tx.insert(termsAgreements).values({
        userId: marketingOnly.userId,
        accountType: 'customer',
        termsType: 'marketing',
        version: 'test',
      });
      await tx
        .insert(interestAreas)
        .values({ customerId: marketingOnly.customerId, sigunguCode: '41273' });
      // 고객 푸시 알림을 켠 기기가 없는 고객(원장님 알림만 켰거나 하나도 안 켰음)도 고른다(#371)
      const ownerDeviceOnly = await readyCustomer(tx);
      await tx
        .update(pushSubscriptions)
        .set({ accountType: 'owner' })
        .where(eq(pushSubscriptions.userId, ownerDeviceOnly.userId));
      const noDevice = await readyCustomer(tx);
      await tx.delete(pushSubscriptions).where(eq(pushSubscriptions.userId, noDevice.userId));
      const sentToday = await readyCustomer(tx);
      await tx.insert(notifications).values({
        userId: sentToday.userId,
        accountType: 'customer',
        event: 'slot.digest',
        dedupeKey: digestDedupeKey(sentToday.customerId, DATE_KEY),
        channel: 'web_push',
        payload: {},
        status: 'sent',
      });

      const target = { dateKey: DATE_KEY, sigunguCodes: ['41273'], shopIds: [shop.shopId] };
      const picked = (await readDigestCustomers(db, { ...target, after: null, limit: 10_000 })).map(
        (c) => c.customerId,
      );
      expect(picked).toEqual(
        expect.arrayContaining([
          ready.customerId,
          favoriteOnly.customerId,
          ownerDeviceOnly.customerId,
          noDevice.customerId,
        ]),
      );
      for (const left of [nothing, quietArea, quietFavorite, withdrawn, marketingOnly, sentToday]) {
        expect(picked).not.toContain(left.customerId);
      }
    });
  });

  it('마지막 고객 다음부터 이어서 읽으면 빠지거나 겹치는 고객이 없고, 남은 수를 센다', async () => {
    await withRollback(async (tx) => {
      const db = tx as unknown as Reader;
      // 시드에 없는 동네라 이 고객들만 나온다
      const expected = await areaCustomers(tx, 5, '99991');
      const target = {
        dateKey: DATE_KEY,
        sigunguCodes: ['99991'],
        shopIds: [crypto.randomUUID()],
      };
      const first = await readDigestCustomers(db, { ...target, after: null, limit: 2 });
      expect(first).toEqual(expected.slice(0, 2));
      const after = first[1].customerId;
      expect(await countDigestCustomers(db, { ...target, after })).toBe(3);
      expect(await readDigestCustomers(db, { ...target, after, limit: 10 })).toEqual(
        expected.slice(2),
      );
      expect(await countDigestCustomers(db, { ...target, after: null })).toBe(5);
    });
  });

  it('승인된 샵의 새로 게시된 매물만 샵마다 세고, 신규 고객 전용은 따로 센다', async () => {
    await withRollback(async (tx) => {
      const db = tx as unknown as Reader;
      const danwon = await createTestShop(tx, { status: 'approved' });
      const sangnok = await createTestShop(tx, {
        status: 'approved',
        sigungu: '안산시 상록구',
        sigunguCode: '41271',
      });
      const oldOnly = await createTestShop(tx, { status: 'approved' });
      const pending = await createTestShop(tx, { status: 'pending' });
      await tx.insert(slots).values([
        testSlot(danwon, '15:00', '16:00', FRESH),
        testSlot(danwon, '16:00', '17:00', { ...FRESH, discountRate: 40, salePrice: 12000 }),
        testSlot(danwon, '17:00', '18:00', {
          ...FRESH,
          discountRate: 50,
          salePrice: 10000,
          newCustomerOnly: true,
        }),
        testSlot(danwon, '18:00', '19:00', {
          status: 'scheduled',
          publishAt: new Date('2026-11-01T14:00:00+09:00'),
        }), // 아직 게시 전
        testSlot(danwon, '12:00', '12:30', FRESH), // 이미 시작함
        testSlot(danwon, '19:00', '20:00', { publishAt: SINCE }), // 지난 알림 때 이미 게시됨
        testSlot(sangnok, '15:00', '16:00', { publishAt: NOW }), // 지금 막 게시됨
        testSlot(oldOnly, '16:00', '17:00'), // 24시간 전에 게시됨
        testSlot(pending, '15:00', '16:00', FRESH), // 승인 전 샵
      ]);

      const rows = only(
        await readDigestShopSlots(db, { since: SINCE, now: NOW }),
        danwon.shopId,
        sangnok.shopId,
        oldOnly.shopId,
        pending.shopId,
      ).sort((a, b) => Number(a.newCustomerOnly) - Number(b.newCustomerOnly));
      expect(rows).toEqual([
        {
          shopId: danwon.shopId,
          sigunguCode: '41273',
          sigungu: '안산시 단원구',
          newCustomerOnly: false,
          count: 2,
          maxDiscount: 40,
        },
        {
          shopId: sangnok.shopId,
          sigunguCode: '41271',
          sigungu: '안산시 상록구',
          newCustomerOnly: false,
          count: 1,
          maxDiscount: 30,
        },
        {
          shopId: danwon.shopId,
          sigunguCode: '41273',
          sigungu: '안산시 단원구',
          newCustomerOnly: true,
          count: 1,
          maxDiscount: 50,
        },
      ]);
    });
  });

  it('고객마다 자기 관심 동네와, 새 매물이 있는 팔로우한 샵만 돌려준다', async () => {
    await withRollback(async (tx) => {
      const db = tx as unknown as Reader;
      const fresh = await createTestShop(tx, { status: 'approved' });
      const quiet = await createTestShop(tx, { status: 'approved' });
      const area = await readyCustomer(tx);
      const follower = await readyCustomer(tx, { area: false });
      const nothing = await readyCustomer(tx, { area: false });
      await tx.insert(favorites).values([
        { customerId: follower.customerId, shopId: fresh.shopId },
        { customerId: follower.customerId, shopId: quiet.shopId },
      ]);
      const customerIds = [area.customerId, follower.customerId, nothing.customerId];
      expect(await readDigestInterests(db, { customerIds, shopIds: [fresh.shopId] })).toEqual(
        new Map([
          [area.customerId, { areaCodes: new Set(['41273']), favoriteShopIds: new Set() }],
          [follower.customerId, { areaCodes: new Set(), favoriteShopIds: new Set([fresh.shopId]) }],
          [nothing.customerId, { areaCodes: new Set(), favoriteShopIds: new Set() }],
        ]),
      );
    });
  });

  it('받을 고객이 1,000명을 넘어도 모두의 알림함에 한 번씩 넣는다. 시간이 다 돼서 멈추면 다음에 남은 고객에게만 넣는다(NOTI-28)', async () => {
    await withRollback(async (tx) => {
      const db = tx as unknown as Db;
      const shop = await createTestShop(tx, {
        status: 'approved',
        sigungu: '없는시 없는구',
        sigunguCode: '99991',
      });
      await tx
        .insert(slots)
        .values([
          testSlot(shop, '15:00', '16:00', FRESH),
          testSlot(shop, '16:00', '17:00', { ...FRESH, newCustomerOnly: true }),
        ]);
      const targets = await areaCustomers(tx, 1_101, '99991');
      const userIds = targets.map(({ userId }) => userId);
      const [visitor, withPush] = targets;
      await createTestReservation(tx, shop, visitor.customerId, '09:00', '10:00', 'completed');
      await tx.insert(pushSubscriptions).values({
        userId: withPush.userId,
        accountType: 'customer',
        endpoint: `https://push.example/${withPush.userId}`,
        p256dh: 'p',
        auth: 'a',
      });
      const inbox = () =>
        tx
          .select({
            userId: notifications.userId,
            dedupeKey: notifications.dedupeKey,
            status: notifications.status,
            payload: notifications.payload,
          })
          .from(notifications)
          .where(
            and(eq(notifications.event, 'slot.digest'), inArray(notifications.userId, userIds)),
          );

      // 첫 묶음 뒤에 시간이 다 된다. 이 테스트 DB에 다른 고객이 있을 수 있어서 더 적게 들어갔을 수 있다
      let checks = 0;
      const stopped = await sendSlotDigest(db, NOW, { hasTime: () => (checks += 1) <= 1 });
      expect(stopped.left).toBeGreaterThanOrEqual(601);
      const early = await inbox();
      expect(early.length).toBeLessThanOrEqual(500);

      const summary = await sendSlotDigest(db, NOW);
      expect(summary).toMatchObject({ failed: 0, left: 0 });
      const rows = await inbox();
      expect(rows).toHaveLength(1_101);
      expect(new Set(rows.map((row) => row.dedupeKey))).toEqual(
        new Set(targets.map(({ customerId }) => digestDedupeKey(customerId, DATE_KEY))),
      );

      const byUser = new Map(rows.map((row) => [row.userId, row]));
      const place = '없는시 없는구에 새 매물';
      // 이력이 있는 고객에게는 신규 고객 전용 매물을 빼고 센다
      expect(byUser.get(visitor.userId)?.payload).toMatchObject({
        ad: true,
        title: `(광고) 투리 · ${place} 1개가 올라왔어요`,
      });
      expect(byUser.get(withPush.userId)).toMatchObject({
        status: 'failed', // 푸시 차례를 기다린다
        payload: { ad: true, title: `(광고) 투리 · ${place} 2개가 올라왔어요` },
      });
      expect(rows.filter((row) => row.status === 'no_device')).toHaveLength(1_100);

      // 다시 불러도 두 번 넣지 않는다
      expect(await sendSlotDigest(db, NOW)).toMatchObject({ customers: 0, sent: 0, left: 0 });
      expect(await inbox()).toHaveLength(1_101);
    });
  });
});
