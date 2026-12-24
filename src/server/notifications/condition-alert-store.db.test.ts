// 조건 알림(C-604 ②, #750)의 매물·손님 읽기와 보내기를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// 매물 시각은 2026-11-01(일) 한국 시간이다(tests/db/fixtures.ts). 푸시만 가짜로 바꾼다(손님에게 기기가 없어 실제로 부르지도 않는다).

import { eq } from 'drizzle-orm';
import { afterAll, expect, it, vi } from 'vitest';

import {
  alertConditions,
  customers,
  menus,
  notifications,
  slots,
  slotWindows,
  termsAgreements,
} from '@/db/schema';
import type { TermsType } from '@/db/schema/accounts';
import { insertSlotWindows } from '@/server/slot-windows/store';

import {
  createTestCustomer,
  createTestReservation,
  createTestShop,
  type TestShop,
  testSlot,
} from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../tests/db/test-db';
import type { ParsedAlertCondition } from './alert-condition-rules';

vi.mock('./send-web-push', () => ({ sendWebPush: async () => 'sent' }));

const { readAlertItems, readAlertTargets, readMorningAlertItemIds } =
  await import('./condition-alert-store');
const { sendConditionAlerts } = await import('./condition-alerts');

type Db = Parameters<typeof sendConditionAlerts>[0];

/** 'HH:MM'(2026-11-01, 한국 시간) */
const at = (hm: string) => new Date(`2026-11-01T${hm}:00+09:00`);
/** 11/1 12:00. 아침 8시가 기준이라 읽을 매물은 10/31 08:00 이후 게시분 */
const NOW = at('12:00');
const SINCE = new Date('2026-10-31T08:00:00+09:00');

const ONLY_AREA: ParsedAlertCondition = {
  weekdays: [],
  timeRanges: [],
  minSalePrice: null,
  maxSalePrice: null,
  sigunguCode: '41273',
  category: null,
  minDiscountRate: null,
};

async function consent(tx: TestTx, userId: string, termsType: TermsType) {
  await tx
    .insert(termsAgreements)
    .values({ userId, accountType: 'customer', termsType, version: 'test' });
}

/** 동의를 켜고 조건(기본: 단원구)을 하나 둔 손님. 조건은 아주 이른 시각에 만든 것으로 둔다 */
async function alertCustomer(
  tx: TestTx,
  options: { night?: boolean; condition?: Partial<ParsedAlertCondition> } = {},
) {
  const customer = await createTestCustomer(tx);
  await consent(tx, customer.userId, 'interest_alert');
  if (options.night) await consent(tx, customer.userId, 'night_alert');
  const made = new Date('2026-10-01T00:00:00+09:00');
  await tx.insert(alertConditions).values({
    customerId: customer.customerId,
    ...ONLY_AREA,
    ...options.condition,
    createdAt: made,
    updatedAt: made,
  });
  return customer;
}

/** 커트(14,000원 30%)·펌(64,000원 20%)을 올린 시간대 */
async function addWindow(
  tx: TestTx,
  shop: TestShop,
  window: { start: string; end: string; publishAt: Date; newCustomerOnly?: boolean },
) {
  const [perm] = await tx
    .insert(menus)
    .values({
      shopId: shop.shopId,
      serviceType: 'perm',
      name: '펌',
      listPrice: 80_000,
      durationMinutes: 120,
      sortOrder: 1,
    })
    .returning();
  const [saved] = await insertSlotWindows(tx, {
    shopId: shop.shopId,
    createdBy: shop.createdBy,
    newCustomerOnly: window.newCustomerOnly ?? false,
    windows: [
      {
        start: at(window.start),
        end: at(window.end),
        publishAt: window.publishAt,
        status: 'published',
      },
    ],
    menus: [
      {
        menuId: perm.id,
        serviceType: 'perm',
        menuName: '펌',
        menuDescription: null,
        listPrice: 80_000,
        durationMinutes: 120,
        discountRate: 20,
        salePrice: 64_000,
      },
      {
        menuId: shop.menuId,
        serviceType: 'cut',
        menuName: '커트',
        menuDescription: null,
        listPrice: 20_000,
        durationMinutes: 60,
        discountRate: 30,
        salePrice: 14_000,
      },
    ],
  });
  return saved.id;
}

describeDb('조건 알림 매물·손님 읽기와 보내기 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('지금 게시중이고 since 뒤에 게시된 한 시술 매물·시간대를 고객 목록과 같은 기준으로 읽는다', async () => {
    await withRollback(async (tx) => {
      const db = tx as unknown as Db;
      const shop = await createTestShop(tx, { status: 'approved', name: '조건 알림 미용실' });
      const pending = await createTestShop(tx, { status: 'pending' });
      const fresh = { publishAt: at('10:00') };
      const [published, overnight, scheduledPassed, newOnly] = await tx
        .insert(slots)
        .values([
          testSlot(shop, '15:00', '16:00', fresh),
          testSlot(shop, '16:00', '17:00', { publishAt: at('02:00') }),
          testSlot(shop, '18:00', '19:00', { status: 'scheduled', publishAt: at('11:00') }),
          // 같은 게시 시각이면 순서가 id로 갈려서 30분 늦게 둔다
          testSlot(shop, '20:00', '21:00', { publishAt: at('10:30'), newCustomerOnly: true }),
        ])
        .returning({ id: slots.id });
      const openWindow = await addWindow(tx, shop, {
        start: '13:00',
        end: '18:00',
        publishAt: at('09:00'),
      });
      const closedWindow = await addWindow(tx, shop, {
        start: '18:00',
        end: '21:00',
        publishAt: at('09:00'),
      });
      await tx
        .update(slotWindows)
        .set({ status: 'closed', closedAt: at('11:00'), closeReason: 'other' })
        .where(eq(slotWindows.id, closedWindow));
      const oldWindow = await addWindow(tx, shop, {
        start: '21:00',
        end: '23:00',
        publishAt: new Date('2026-10-31T07:59:00+09:00'),
      });
      await tx.insert(slots).values([
        testSlot(shop, '17:00', '18:00'), // since 전에 게시됨(10/30)
        testSlot(shop, '19:00', '20:00', { status: 'scheduled', publishAt: at('14:00') }), // 아직 게시 전
        testSlot(shop, '11:00', '12:00', fresh), // 이미 시작함
        testSlot(shop, '13:00', '14:00', { ...fresh, windowId: openWindow }), // 시간대 안 칸
        testSlot(shop, '21:00', '22:00', { ...fresh, status: 'closed', closeReason: 'other' }), // 마감
        testSlot(pending, '15:00', '16:00', fresh), // 승인 전 샵
      ]);

      const items = await readAlertItems(db, { since: SINCE, now: NOW });
      expect(items.map((item) => item.id)).toEqual([
        overnight.id,
        openWindow,
        published.id,
        newOnly.id,
        scheduledPassed.id,
      ]);
      expect(items.map((item) => item.id)).not.toContain(oldWindow);
      expect(items.find((item) => item.id === published.id)).toEqual({
        kind: 'slot',
        id: published.id,
        shopId: shop.shopId,
        shopName: '조건 알림 미용실',
        sigunguCode: '41273',
        category: 'hair',
        startAt: at('15:00'),
        endAt: at('16:00'),
        publishAt: at('10:00'),
        newCustomerOnly: false,
        services: [{ name: '커트', salePrice: 14000, discountRate: 30 }],
      });
      expect(items.find((item) => item.id === newOnly.id)?.newCustomerOnly).toBe(true);
      // 시간대 서비스는 샵의 메뉴 순서(커트 0, 펌 1)
      expect(items.find((item) => item.id === openWindow)).toMatchObject({
        kind: 'window',
        startAt: at('13:00'),
        endAt: at('18:00'),
        services: [
          { name: '커트', salePrice: 14000, discountRate: 30 },
          { name: '펌', salePrice: 64000, discountRate: 20 },
        ],
      });

      // 넘긴 매물만(방금 저장한 매물을 바로 보낼 때)
      const only = await readAlertItems(db, {
        since: SINCE,
        now: NOW,
        scope: { slotIds: [published.id], windowIds: [] },
      });
      expect(only.map((item) => item.id)).toEqual([published.id]);
      const onlyWindow = await readAlertItems(db, {
        since: SINCE,
        now: NOW,
        scope: { slotIds: [], windowIds: [openWindow, closedWindow] },
      });
      expect(onlyWindow.map((item) => item.id)).toEqual([openWindow]);
    });
  });

  it('다시 열린 한 시술 매물은 게시 시각과 다시 연 시각 중 늦은 것으로 고르고 그 시각을 게시 시각으로 돌려준다(#750 12/11)', async () => {
    await withRollback(async (tx) => {
      const db = tx as unknown as Db;
      const shop = await createTestShop(tx, { status: 'approved' });
      // since(10/31 08:00) 전에 게시된 매물들
      const old = new Date('2026-10-30T09:00:00+09:00');
      const [reopened, reopenedBeforeSince, notReopened, reopenedBeforePublish] = await tx
        .insert(slots)
        .values([
          testSlot(shop, '15:00', '16:00', { publishAt: old, reopenedAt: at('11:00') }),
          testSlot(shop, '16:00', '17:00', {
            publishAt: old,
            reopenedAt: new Date('2026-10-31T07:59:00+09:00'),
          }),
          testSlot(shop, '17:00', '18:00', { publishAt: old }),
          // 게시 전에 다시 열렸으면 게시 시각이 늦다
          testSlot(shop, '18:00', '19:00', {
            publishAt: at('10:00'),
            reopenedAt: new Date('2026-10-30T12:00:00+09:00'),
          }),
        ])
        .returning({ id: slots.id });
      const ids = [reopened, reopenedBeforeSince, notReopened, reopenedBeforePublish].map(
        (row) => row.id,
      );

      const items = await readAlertItems(db, {
        since: SINCE,
        now: NOW,
        scope: { slotIds: ids, windowIds: [] },
      });
      expect(items.map((item) => [item.id, item.publishAt])).toEqual([
        [reopenedBeforePublish.id, at('10:00')],
        [reopened.id, at('11:00')],
      ]);
      // 다시 연 시각이 아직 오지 않은 것처럼 지금보다 늦으면 읽지 않는다
      expect(
        (
          await readAlertItems(db, {
            since: SINCE,
            now: at('10:59'),
            scope: { slotIds: ids, windowIds: [] },
          })
        ).map((item) => item.id),
      ).toEqual([reopenedBeforePublish.id]);
    });
  });

  it('손님마다 since 뒤 아침 모음에 담겼던 매물 id 중 넘긴 것만 읽는다(#750 12/11)', async () => {
    await withRollback(async (tx) => {
      const db = tx as unknown as Db;
      const a = await createTestCustomer(tx);
      const b = await createTestCustomer(tx);
      const other = await createTestCustomer(tx);
      let n = 0;
      const row = (
        userId: string,
        event: string,
        payload: Record<string, unknown>,
        createdAt: Date,
      ) => ({
        userId,
        accountType: 'customer',
        event,
        channel: 'web_push',
        dedupeKey: `test-morning-items:${(n += 1)}`,
        payload: { title: '모음', body: '', url: '/', ...payload },
        status: 'no_device',
        createdAt,
      });
      await tx.insert(notifications).values([
        row(a.userId, 'condition_alert.morning', { itemIds: ['s1', 's2', 's9'] }, at('08:05')),
        // since 전의 아침 모음
        row(
          a.userId,
          'condition_alert.morning',
          { itemIds: ['s3'] },
          new Date('2026-10-20T08:05:00+09:00'),
        ),
        // 하나씩 보낸 알림이나 담긴 매물을 남기기 전의 아침 모음은 보지 않는다
        row(a.userId, 'condition_alert', { itemIds: ['s4'] }, at('09:00')),
        row(a.userId, 'condition_alert.morning', {}, at('08:06')),
        row(b.userId, 'condition_alert.morning', { itemIds: ['s2'] }, at('08:05')),
        // 넘기지 않은 손님
        row(other.userId, 'condition_alert.morning', { itemIds: ['s1'] }, at('08:05')),
      ]);

      const read = await readMorningAlertItemIds(db, {
        userIds: [a.userId, b.userId],
        itemIds: ['s1', 's2', 's3', 's4'],
        since: SINCE,
      });
      expect(
        Object.fromEntries([...read].map(([userId, items]) => [userId, [...items].sort()])),
      ).toEqual({ [a.userId]: ['s1', 's2'], [b.userId]: ['s2'] });
      expect(
        await readMorningAlertItemIds(db, { userIds: [a.userId], itemIds: [], since: SINCE }),
      ).toEqual(new Map());
    });
  });

  it('조건이 있고 새 매물 알림 동의를 켠, 탈퇴하지 않은 손님만 읽는다. 밤에도 받기와 조건(만든 순서)을 같이 읽는다', async () => {
    await withRollback(async (tx) => {
      const db = tx as unknown as Db;
      const day = await alertCustomer(tx);
      const night = await alertCustomer(tx, { night: true });
      await tx.insert(alertConditions).values({
        customerId: night.customerId,
        ...ONLY_AREA,
        sigunguCode: '41271',
        createdAt: new Date('2026-09-01T00:00:00+09:00'),
      });
      const nightOff = await alertCustomer(tx, { night: true });
      await tx
        .update(termsAgreements)
        .set({ withdrawnAt: NOW })
        .where(eq(termsAgreements.userId, nightOff.userId));
      await consent(tx, nightOff.userId, 'interest_alert');

      const noCondition = await createTestCustomer(tx);
      await consent(tx, noCondition.userId, 'interest_alert');
      const consentOff = await alertCustomer(tx);
      await tx
        .update(termsAgreements)
        .set({ withdrawnAt: NOW })
        .where(eq(termsAgreements.userId, consentOff.userId));
      const marketingOnly = await createTestCustomer(tx);
      await consent(tx, marketingOnly.userId, 'marketing');
      await tx
        .insert(alertConditions)
        .values({ customerId: marketingOnly.customerId, ...ONLY_AREA });
      const withdrawn = await alertCustomer(tx);
      await tx
        .update(customers)
        .set({ withdrawnAt: NOW })
        .where(eq(customers.id, withdrawn.customerId));

      const targets = await readAlertTargets(db);
      const byId = new Map(targets.map((target) => [target.customerId, target]));
      expect(byId.get(day.customerId)).toMatchObject({ userId: day.userId, nightAlert: false });
      expect(byId.get(nightOff.customerId)?.nightAlert).toBe(false);
      const nightTarget = byId.get(night.customerId);
      expect(nightTarget?.nightAlert).toBe(true);
      expect(nightTarget?.conditions.map((condition) => condition.sigunguCode)).toEqual([
        '41271',
        '41273',
      ]);
      for (const left of [noCondition, consentOff, marketingOnly, withdrawn]) {
        expect(byId.has(left.customerId)).toBe(false);
      }
    });
  });

  it('맞는 매물을 손님마다 한 번 알림함에 남기고, 이력 있는 샵의 신규 고객 전용 매물은 보내지 않는다. 다시 돌아도 두 번 가지 않는다', async () => {
    await withRollback(async (tx) => {
      const db = tx as unknown as Db;
      const shop = await createTestShop(tx, { status: 'approved', name: '조건 알림 미용실' });
      const fresh = { publishAt: at('10:00') };
      const [open, newOnly] = await tx
        .insert(slots)
        .values([
          testSlot(shop, '15:00', '16:00', fresh),
          testSlot(shop, '16:00', '17:00', { ...fresh, newCustomerOnly: true }),
          // 할인율이 조건(30% 이상)보다 낮다
          testSlot(shop, '17:00', '18:00', { ...fresh, discountRate: 10, salePrice: 18000 }),
        ])
        .returning({ id: slots.id });
      const visited = await alertCustomer(tx, { condition: { minDiscountRate: 30 } });
      await createTestReservation(tx, shop, visited.customerId, '09:00', '10:00', 'completed');
      const fresh2 = await alertCustomer(tx, { condition: { minDiscountRate: 30 } });

      const keys = async (userId: string) =>
        (
          await tx
            .select({ key: notifications.dedupeKey, event: notifications.event })
            .from(notifications)
            .where(eq(notifications.userId, userId))
        )
          .map((row) => `${row.event} ${row.key}`)
          .sort();

      const first = await sendConditionAlerts(db, NOW);
      expect(first).toMatchObject({ sent: 3, morning: 0, failed: 0 });
      expect(await keys(visited.userId)).toEqual([
        `condition_alert condition_alert:${visited.customerId}:${open.id}`,
      ]);
      expect(await keys(fresh2.userId)).toEqual(
        [
          `condition_alert condition_alert:${fresh2.customerId}:${open.id}`,
          `condition_alert condition_alert:${fresh2.customerId}:${newOnly.id}`,
        ].sort(),
      );

      const second = await sendConditionAlerts(db, NOW);
      expect(second).toMatchObject({ sent: 0, failed: 0 });
      expect(await keys(fresh2.userId)).toHaveLength(2);
    });
  });
});
