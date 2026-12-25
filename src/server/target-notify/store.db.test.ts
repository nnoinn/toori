// 대상 지정 알림(A-109)의 받을 사람 고르기·알림함 넣기를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// 기댓값의 근거: docs/stage3-spec.md A-109(지역은 고객 관심 동네·원장님 샵 지역, 광고성은 marketing 동의자만),
// 12/10 계획(고객 업종은 거르지 않음 (가), 원장님은 입점 승인된 샵만·특정 계정은 탈퇴만 아니면, 원장님은 정보성만)
// 다른 테스트의 데이터가 있어도 되게, 수는 이 테스트가 만든 계정이 들어갔는지·빠졌는지로 본다.

import { and, eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import {
  customers,
  interestAreas,
  notifications,
  owners,
  pushSubscriptions,
  shops,
  termsAgreements,
} from '@/db/schema';

import { createTestCustomer, createTestShop } from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../tests/db/test-db';
import type { TargetFilter } from './rules';
import {
  countTargetRecipients,
  insertTargetNotifications,
  markTargetNotificationFailed,
  selectTargetRecipients,
} from './store';

const NOW = new Date('2099-01-01T01:00:00Z');
const SANGNOK = '41271';
const DANWON = '41273';
const ALL = 100_000;

async function customer(
  tx: TestTx,
  input: {
    areas?: string[];
    marketing?: 'on' | 'withdrawn' | 'owner_only';
    withdrawn?: boolean;
  } = {},
) {
  const made = await createTestCustomer(tx);
  for (const code of input.areas ?? []) {
    await tx.insert(interestAreas).values({ customerId: made.customerId, sigunguCode: code });
  }
  if (input.marketing) {
    await tx.insert(termsAgreements).values({
      userId: made.userId,
      accountType: input.marketing === 'owner_only' ? 'owner' : 'customer',
      termsType: 'marketing',
      version: '2026-10-01',
      withdrawnAt: input.marketing === 'withdrawn' ? NOW : null,
    });
  }
  if (input.withdrawn) {
    await tx.update(customers).set({ withdrawnAt: NOW }).where(eq(customers.id, made.customerId));
  }
  return made;
}

async function owner(
  tx: TestTx,
  shop: Partial<typeof shops.$inferInsert>,
  input: { withdrawn?: boolean } = {},
) {
  const { shopId } = await createTestShop(tx, shop);
  const [row] = await tx
    .select({ ownerId: owners.id, userId: owners.userId })
    .from(shops)
    .innerJoin(owners, eq(owners.id, shops.ownerId))
    .where(eq(shops.id, shopId));
  if (input.withdrawn) {
    await tx.update(owners).set({ withdrawnAt: NOW }).where(eq(owners.id, row.ownerId));
  }
  return row;
}

function filter(patch: Partial<TargetFilter>): TargetFilter {
  return {
    audience: 'customer',
    accountIds: null,
    kind: 'info',
    regionCodes: [],
    categories: [],
    ...patch,
  };
}

describeDb('대상 지정 알림 받을 사람 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('고객: 탈퇴하지 않은 고객, 지역은 관심 동네, 광고성은 고객 계정의 철회하지 않은 marketing 동의가 있어야 한다', async () => {
    await withRollback(async (tx) => {
      const noConsent = await customer(tx, { areas: [SANGNOK] });
      const agreed = await customer(tx, { areas: [DANWON], marketing: 'on' });
      const withdrawnConsent = await customer(tx, { areas: [SANGNOK], marketing: 'withdrawn' });
      const ownerConsent = await customer(tx, { areas: [SANGNOK], marketing: 'owner_only' });
      const gone = await customer(tx, { areas: [SANGNOK], marketing: 'on', withdrawn: true });
      const noArea = await customer(tx, { marketing: 'on' });
      const mine = [noConsent, agreed, withdrawnConsent, ownerConsent, gone, noArea];
      const picked = async (patch: Partial<TargetFilter>) => {
        const userIds = new Set(await selectTargetRecipients(tx, filter(patch), ALL));
        return mine.filter((c) => userIds.has(c.userId));
      };

      expect(await picked({})).toEqual([noConsent, agreed, withdrawnConsent, ownerConsent, noArea]);
      expect(await picked({ regionCodes: [SANGNOK] })).toEqual([
        noConsent,
        withdrawnConsent,
        ownerConsent,
      ]);
      expect(await picked({ regionCodes: [SANGNOK, DANWON] })).toEqual([
        noConsent,
        agreed,
        withdrawnConsent,
        ownerConsent,
      ]);
      expect(await picked({ kind: 'ad' })).toEqual([agreed, noArea]);
      expect(await picked({ kind: 'ad', regionCodes: [DANWON] })).toEqual([agreed]);
      expect(await picked({ kind: 'ad', regionCodes: [SANGNOK] })).toEqual([]);
    });
  });

  it('원장님: 탈퇴하지 않았고 입점 승인된 샵이 있는 원장님, 지역·업종은 그 샵 기준이다', async () => {
    await withRollback(async (tx) => {
      const hairDanwon = await owner(tx, { status: 'approved', category: 'hair' });
      const nailSangnok = await owner(tx, {
        status: 'approved',
        category: 'nail_lash',
        sigungu: '안산시 상록구',
        sigunguCode: SANGNOK,
      });
      const pending = await owner(tx, { status: 'pending' });
      const rejected = await owner(tx, { status: 'rejected' });
      const gone = await owner(tx, { status: 'approved' }, { withdrawn: true });
      const mine = [hairDanwon, nailSangnok, pending, rejected, gone];
      const picked = async (patch: Partial<TargetFilter>) => {
        const userIds = new Set(
          await selectTargetRecipients(tx, filter({ audience: 'owner', ...patch }), ALL),
        );
        return mine.filter((o) => userIds.has(o.userId));
      };

      expect(await picked({})).toEqual([hairDanwon, nailSangnok]);
      expect(await picked({ regionCodes: [SANGNOK] })).toEqual([nailSangnok]);
      expect(await picked({ categories: ['hair'] })).toEqual([hairDanwon]);
      expect(await picked({ categories: ['hair', 'nail_lash'] })).toEqual([
        hairDanwon,
        nailSangnok,
      ]);
      expect(await picked({ regionCodes: [SANGNOK], categories: ['hair'] })).toEqual([]);
    });
  });

  it('특정 계정: 그 계정 하나만, 탈퇴했으면 없음. 원장님은 승인 전이어도 받는다', async () => {
    await withRollback(async (tx) => {
      const one = await customer(tx);
      await customer(tx);
      const gone = await customer(tx, { withdrawn: true });
      const pending = await owner(tx, { status: 'pending' });
      const goneOwner = await owner(tx, { status: 'approved' }, { withdrawn: true });

      expect(
        await selectTargetRecipients(tx, filter({ accountIds: [one.customerId] }), ALL),
      ).toEqual([one.userId]);
      expect(
        await selectTargetRecipients(tx, filter({ accountIds: [gone.customerId] }), ALL),
      ).toEqual([]);
      expect(
        await selectTargetRecipients(
          tx,
          filter({ audience: 'owner', accountIds: [pending.ownerId] }),
          ALL,
        ),
      ).toEqual([pending.userId]);
      expect(
        await selectTargetRecipients(
          tx,
          filter({ audience: 'owner', accountIds: [goneOwner.ownerId] }),
          ALL,
        ),
      ).toEqual([]);
      // 고객 id를 원장님으로 보내면 아무도 고르지 않는다
      expect(
        await selectTargetRecipients(
          tx,
          filter({ audience: 'owner', accountIds: [one.customerId] }),
          ALL,
        ),
      ).toEqual([]);
      expect(await countTargetRecipients(tx, filter({ accountIds: [one.customerId] }))).toBe(1);
    });
  });

  it('여러 계정: 고른 계정만 받고, 탈퇴한 계정과 광고성에 동의하지 않은 고객은 빠진다. 고르지 않은 사람은 받지 않는다', async () => {
    await withRollback(async (tx) => {
      const agreed = await customer(tx, { marketing: 'on' });
      const noConsent = await customer(tx);
      const gone = await customer(tx, { marketing: 'on', withdrawn: true });
      const notChosen = await customer(tx, { marketing: 'on' });
      const accountIds = [agreed, noConsent, gone].map((c) => c.customerId);
      const info = filter({ accountIds });
      const ad = filter({ kind: 'ad', accountIds });

      const infoIds = await selectTargetRecipients(tx, info, ALL);
      expect(new Set(infoIds)).toEqual(new Set([agreed.userId, noConsent.userId]));
      expect(infoIds).not.toContain(notChosen.userId);
      expect(await countTargetRecipients(tx, info)).toBe(2);
      expect(await selectTargetRecipients(tx, ad, ALL)).toEqual([agreed.userId]);
      expect(await countTargetRecipients(tx, ad)).toBe(1);

      const pending = await owner(tx, { status: 'pending' });
      const approved = await owner(tx, { status: 'approved' });
      const goneOwner = await owner(tx, { status: 'approved' }, { withdrawn: true });
      await owner(tx, { status: 'approved' });
      const owners = filter({
        audience: 'owner',
        accountIds: [pending, approved, goneOwner].map((o) => o.ownerId),
      });
      expect(new Set(await selectTargetRecipients(tx, owners, ALL))).toEqual(
        new Set([pending.userId, approved.userId]),
      );
      expect(await countTargetRecipients(tx, owners)).toBe(2);
    });
  });

  it('받을 사람 수는 고른 사람 수와 같고, 맞는 사람이 늘면 하나 늘며, limit명까지만 고른다', async () => {
    await withRollback(async (tx) => {
      await customer(tx, { areas: [SANGNOK], marketing: 'on' });
      const adSangnok = filter({ kind: 'ad', regionCodes: [SANGNOK] });
      const before = await countTargetRecipients(tx, adSangnok);
      expect(before).toBe((await selectTargetRecipients(tx, adSangnok, ALL)).length);
      await customer(tx, { areas: [SANGNOK], marketing: 'on' });
      await customer(tx, { areas: [SANGNOK] });
      expect(await countTargetRecipients(tx, adSangnok)).toBe(before + 1);
      expect(await selectTargetRecipients(tx, adSangnok, 1)).toHaveLength(1);

      const ownersBefore = await countTargetRecipients(tx, filter({ audience: 'owner' }));
      await owner(tx, { status: 'approved' });
      await owner(tx, { status: 'pending' });
      expect(await countTargetRecipients(tx, filter({ audience: 'owner' }))).toBe(ownersBefore + 1);
    });
  });

  it('알림함 넣기: 그 계정 종류의 푸시를 켜 둔 사람은 sent, 아니면 no_device. 같은 보내기를 다시 넣으면 넣지 않는다', async () => {
    await withRollback(async (tx) => {
      const withPush = await customer(tx);
      const ownerPushOnly = await customer(tx);
      const none = await customer(tx);
      await tx.insert(pushSubscriptions).values([
        {
          userId: withPush.userId,
          accountType: 'customer',
          endpoint: `https://push.test/${crypto.randomUUID()}`,
          p256dh: 'p',
          auth: 'a',
        },
        {
          userId: ownerPushOnly.userId,
          accountType: 'owner',
          endpoint: `https://push.test/${crypto.randomUUID()}`,
          p256dh: 'p',
          auth: 'a',
        },
      ]);
      const sendId = crypto.randomUUID();
      const message = { title: '(광고) 주말 특가', body: '본문', url: '/home' };
      const userIds = [withPush.userId, ownerPushOnly.userId, none.userId];
      const inserted = await insertTargetNotifications(tx, {
        sendId,
        audience: 'customer',
        userIds,
        message,
      });
      expect(new Map(inserted.map((row) => [row.userId, row.status]))).toEqual(
        new Map([
          [withPush.userId, 'sending'],
          [ownerPushOnly.userId, 'no_device'],
          [none.userId, 'no_device'],
        ]),
      );
      const [saved] = await tx
        .select()
        .from(notifications)
        .where(eq(notifications.id, inserted.find((r) => r.userId === none.userId)!.id));
      expect(saved).toMatchObject({
        userId: none.userId,
        accountType: 'customer',
        event: 'admin.target_notify',
        dedupeKey: `admin.target_notify:${sendId}:customer:${none.userId}`,
        channel: 'web_push',
        payload: message,
        status: 'no_device',
      });

      expect(
        await insertTargetNotifications(tx, { sendId, audience: 'customer', userIds, message }),
      ).toEqual([]);
      expect(
        await insertTargetNotifications(tx, {
          sendId: crypto.randomUUID(),
          audience: 'customer',
          userIds: [none.userId],
          message,
        }),
      ).toHaveLength(1);
      expect(
        await insertTargetNotifications(tx, { sendId, audience: 'customer', userIds: [], message }),
      ).toEqual([]);

      const sent = inserted.find((r) => r.userId === withPush.userId)!;
      // 푸시를 보내기 전에는 보내지 못함과 보내는 중 표시로 둔다(#1023 서-12)
      const [sending] = await tx
        .select({ status: notifications.status, error: notifications.error })
        .from(notifications)
        .where(eq(notifications.id, sent.id));
      expect(sending).toEqual({
        status: 'failed',
        error: expect.stringMatching(/^sending:\d{4}-/),
      });
      await markTargetNotificationFailed(tx, sent.id, 'failed');
      const [failed] = await tx
        .select({ status: notifications.status, error: notifications.error })
        .from(notifications)
        .where(and(eq(notifications.id, sent.id)));
      expect(failed).toEqual({ status: 'failed', error: 'failed' });
    });
  });
});
