// 운영자 알림 목록 화면(#373 ⑤)의 조회를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// 알림함 기간 안의 보내지 못함·기기 없음만, 받는 사람(이름·샵·역할)과 지금 기기 수를 읽는지, 검색·거르기·정렬이 맞는지(#1075), 알림 상세(#1240)를 본다.

import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import type { getDb } from '@/db';
import { customers, notifications, owners, pushSubscriptions, shopMembers } from '@/db/schema';
import { queuedMark, sendingMark } from '@/server/notifications/push-sending';
import { PUSH_QUEUE_LATE_MINUTES, PUSH_SENDING_MINUTES } from '@/server/policy/notifications';

import {
  createTestCustomer,
  createTestDesigner,
  createTestShop,
  createTestUser,
} from '../../../../tests/db/fixtures';
import { closeTestDb, describeDb, withRollback } from '../../../../tests/db/test-db';
import { ADMIN_PAGE_SIZE } from '../lookup';
import { ISSUE_REASONS, type NotificationIssueTab } from './format';
import {
  countMatchingIssues,
  type IssueSearch,
  selectNotificationDetail,
  selectNotificationIssues,
} from './queries';

type Tx = Parameters<Parameters<typeof withRollback>[0]>[0];
type Db = ReturnType<typeof getDb>;

/** 11/16 12:00(한국 시간) */
const NOW = new Date('2026-11-16T03:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;

let seq = 0;

async function addNotification(
  tx: Tx,
  input: {
    userId: string;
    accountType: 'customer' | 'owner';
    status: string;
    createdAt: Date;
    title: string;
    /** 알림 내용. 안 주면 '내용' */
    body?: string;
    /** 보내지 못한 이유. 안 주면 보내지 못함은 구독 끝남 */
    error?: string;
  },
): Promise<string> {
  seq += 1;
  const [row] = await tx
    .insert(notifications)
    .values({
      userId: input.userId,
      accountType: input.accountType,
      event: 'test.issue',
      channel: 'web_push',
      dedupeKey: `test:issue:${input.userId}:${seq}`,
      payload: { title: input.title, body: input.body ?? '내용', url: '/' },
      status: input.status,
      error: input.error ?? (input.status === 'failed' ? 'expired' : null),
      createdAt: input.createdAt,
    })
    .returning({ id: notifications.id });
  return row.id;
}

/** 한국 시각 */
const kst = (dateTime: string) => new Date(`${dateTime}+09:00`);

/** 맞는 알림의 번호를 보이는 순서대로. 목록과 탭의 수가 같은지도 본다 */
async function findIssues(
  db: Db,
  tab: NotificationIssueTab,
  search: IssueSearch & { sort?: Parameters<typeof selectNotificationIssues>[1]['sort'] },
): Promise<string[]> {
  const total = (await countMatchingIssues(db, NOW, search))[tab];
  const { rows } = await selectNotificationIssues(db, { ...search, tab, page: 1, now: NOW, total });
  expect(rows).toHaveLength(total);
  return rows.map((row) => row.notificationId);
}

describeDb('운영자 알림 목록 조회 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('알림함 기간 안의 보내지 못함·기기 없음만 종류마다 세고, 받는 사람과 지금 기기 수를 함께 읽는다', async () => {
    await withRollback(async (tx) => {
      const db = tx as unknown as Db;
      const customer = await createTestCustomer(tx);
      const shop = await createTestShop(tx);
      await tx.insert(pushSubscriptions).values({
        userId: customer.userId,
        accountType: 'customer',
        endpoint: `https://push.example/${customer.userId}`,
        p256dh: 'p',
        auth: 'a',
      });
      const failed = await addNotification(tx, {
        userId: customer.userId,
        accountType: 'customer',
        status: 'failed',
        createdAt: new Date(NOW.getTime() - 60_000),
        title: '예약이 확정됐어요',
      });
      const noDevice = await addNotification(tx, {
        userId: shop.createdBy,
        accountType: 'owner',
        status: 'no_device',
        createdAt: new Date(NOW.getTime() - 120_000),
        title: '새 예약이 들어왔어요',
      });
      const sent = await addNotification(tx, {
        userId: customer.userId,
        accountType: 'customer',
        status: 'sent',
        createdAt: NOW,
        title: '보낸 알림',
      });
      const old = await addNotification(tx, {
        userId: customer.userId,
        accountType: 'customer',
        status: 'failed',
        createdAt: new Date(NOW.getTime() - 91 * DAY),
        title: '오래된 알림',
      });

      const sending = await addNotification(tx, {
        userId: customer.userId,
        accountType: 'customer',
        status: 'failed',
        createdAt: NOW,
        title: '보내는 중',
      });
      await tx
        .update(notifications)
        .set({ error: sendingMark(NOW) })
        .where(eq(notifications.id, sending));

      const counts = await countMatchingIssues(db, NOW, {});
      expect(counts.failed).toBeGreaterThanOrEqual(1);
      expect(counts.no_device).toBeGreaterThanOrEqual(1);

      const failedPage = await selectNotificationIssues(db, {
        tab: 'failed',
        page: 1,
        now: NOW,
        total: counts.failed,
      });
      const failedIds = failedPage.rows.map((row) => row.notificationId);
      expect(failedIds).toContain(failed);
      expect(failedIds).not.toContain(sent);
      expect(failedIds).not.toContain(old);
      expect(failedIds).not.toContain(sending);
      expect(failedPage.rows.find((row) => row.notificationId === failed)).toMatchObject({
        recipient: { kind: 'customer', customerId: customer.customerId, name: '테스트 고객' },
        title: '예약이 확정됐어요',
        body: '내용',
        error: 'expired',
        readAt: null,
        devices: 1,
      });

      const noDevicePage = await selectNotificationIssues(db, {
        tab: 'no_device',
        page: 1,
        now: NOW,
        total: counts.no_device,
      });
      expect(noDevicePage.rows.find((row) => row.notificationId === noDevice)).toMatchObject({
        recipient: {
          kind: 'owner',
          name: '테스트 원장',
          shop: { name: '테스트 미용실', role: 'owner' },
        },
        title: '새 예약이 들어왔어요',
        devices: 0,
      });
      expect(noDevicePage.rows.map((row) => row.notificationId)).not.toContain(failed);
    });
  });

  it('매니저와 디자이너는 지금 연결된 샵과 역할로 보이고, 사람 이름과 샵 이름으로 찾는다. 샵을 떠난 계정은 샵 이름으로 찾히지 않는다', async () => {
    await withRollback(async (tx) => {
      const db = tx as unknown as Db;
      const key = crypto.randomUUID().slice(0, 8);
      const shop = await createTestShop(tx, { name: `알림 샵 ${key}` });
      const [owner] = await tx
        .select({ id: owners.id })
        .from(owners)
        .where(eq(owners.userId, shop.createdBy));
      const customer = await createTestCustomer(tx);
      await tx
        .update(customers)
        .set({ name: `하늘 ${key}` })
        .where(eq(customers.id, customer.customerId));

      const at = kst('2026-11-15T09:00:00');
      const notify = (userId: string, accountType: 'customer' | 'owner') =>
        addNotification(tx, {
          userId,
          accountType,
          status: 'failed',
          createdAt: at,
          title: '알림',
        });
      const addStaff = async (name: string, isManager: boolean, endedAt?: Date) => {
        const userId = await createTestUser(tx);
        const [account] = await tx
          .insert(owners)
          .values({ userId, name, phone: '000-0000-0000' })
          .returning({ id: owners.id });
        await tx.insert(shopMembers).values({
          shopId: shop.shopId,
          ownerId: account.id,
          role: 'staff',
          isManager,
          designerId: isManager ? null : await createTestDesigner(tx, shop.shopId, name),
          invitedBy: owner.id,
          joinedAt: kst('2026-11-01T09:00:00'),
          ...(endedAt ? { endedAt, endReason: 'left', endedBy: account.id } : {}),
        });
        return notify(userId, 'owner');
      };
      const toOwner = await notify(shop.createdBy, 'owner');
      const toManager = await addStaff('수아', true);
      const toDesigner = await addStaff(`민지 ${key}`, false);
      const toLeft = await addStaff(`떠난이 ${key}`, false, kst('2026-11-10T09:00:00'));
      const toCustomer = await notify(customer.userId, 'customer');

      const find = async (query: string) => (await findIssues(db, 'failed', { query })).sort();
      // 띄어 써도 붙여 써도 같다. 떠난 사람과 손님은 샵 이름으로 나오지 않는다
      expect(await find(`알림샵 ${key}`)).toEqual([toOwner, toManager, toDesigner].sort());
      expect(await find(`민지${key}`)).toEqual([toDesigner]);
      expect(await find(`떠난이${key}`)).toEqual([toLeft]);
      expect(await find(`하늘 ${key}`)).toEqual([toCustomer]);

      const { rows } = await selectNotificationIssues(db, {
        tab: 'failed',
        query: key,
        page: 1,
        now: NOW,
        total: 5,
      });
      const recipientOf = new Map(rows.map((row) => [row.notificationId, row.recipient]));
      const name = `알림 샵 ${key}`;
      expect(recipientOf.get(toOwner)).toMatchObject({ shop: { name, role: 'owner' } });
      expect(recipientOf.get(toManager)).toMatchObject({
        name: '수아',
        shop: { name, role: 'manager' },
      });
      expect(recipientOf.get(toDesigner)).toMatchObject({
        name: `민지 ${key}`,
        shop: { name, role: 'designer' },
      });
      expect(recipientOf.get(toLeft)).toMatchObject({ name: `떠난이 ${key}`, shop: null });
    });
  });

  it('탈퇴하고 다시 가입한 사람의 알림도 한 번만 나오고, 지금 쓰는 계정으로 보인다. 모두 탈퇴했으면 마지막 계정이다', async () => {
    await withRollback(async (tx) => {
      const db = tx as unknown as Db;
      const key = crypto.randomUUID().slice(0, 8);
      /** 한 로그인에 계정 셋: 먼저 탈퇴, 나중에 탈퇴, 그리고 last */
      const addAccounts = async (last: Date | null) => {
        const userId = await createTestUser(tx);
        const accounts = [
          { name: `둘째 ${key}`, withdrawnAt: kst('2026-09-01T09:00:00') },
          { name: `첫째 ${key}`, withdrawnAt: kst('2026-05-01T09:00:00') },
          { name: `셋째 ${key}`, withdrawnAt: last },
        ];
        await tx
          .insert(customers)
          .values(accounts.map((account) => ({ ...account, userId, nickname: key })));
        await tx
          .insert(owners)
          .values(accounts.map((account) => ({ ...account, userId, phone: '000-0000-0000' })));
        return userId;
      };
      const active = await addAccounts(null);
      const gone = await addAccounts(kst('2026-07-01T09:00:00'));
      const sent = [];
      for (const userId of [active, gone]) {
        for (const accountType of ['customer', 'owner'] as const) {
          const createdAt = kst('2026-11-15T09:00:00');
          const input = { userId, accountType, status: 'failed', createdAt, title: '알림' };
          sent.push(await addNotification(tx, input));
        }
      }

      const { failed } = await countMatchingIssues(db, NOW, { query: key });
      expect(failed).toBe(4);
      const { rows } = await selectNotificationIssues(db, {
        tab: 'failed',
        query: key,
        page: 1,
        now: NOW,
        total: failed,
      });
      const nameOf = new Map(rows.map((row) => [row.notificationId, row.recipient?.name]));
      // 알림 상세도 목록과 같은 계정을 보여 준다
      for (const id of sent) {
        const detail = await selectNotificationDetail(db, id, NOW);
        expect(detail?.recipient?.name).toBe(nameOf.get(id));
      }
      expect(rows).toHaveLength(4);
      expect(sent.map((id) => nameOf.get(id))).toEqual([
        `셋째 ${key}`,
        `셋째 ${key}`,
        `둘째 ${key}`,
        `둘째 ${key}`,
      ]);
    });
  });

  it('생긴 날(한국 날짜), 받는 사람, 이유를 섞어 거르면 모두 맞는 알림만 나온다. 이유는 보내지 못함에만 걸린다', async () => {
    await withRollback(async (tx) => {
      const db = tx as unknown as Db;
      const key = crypto.randomUUID().slice(0, 8);
      const shop = await createTestShop(tx, { name: `거르기 샵 ${key}` });
      const customer = await createTestCustomer(tx);
      await tx
        .update(customers)
        .set({ name: `거르기 손님 ${key}` })
        .where(eq(customers.id, customer.customerId));
      const add = (
        accountType: 'customer' | 'owner',
        createdAt: string,
        error: string | null = 'expired',
      ) =>
        addNotification(tx, {
          userId: accountType === 'customer' ? customer.userId : shop.createdBy,
          accountType,
          status: error === null ? 'no_device' : 'failed',
          createdAt: kst(createdAt),
          title: '알림',
          error: error ?? undefined,
        });
      const find = (search: IssueSearch, tab: NotificationIssueTab = 'failed') =>
        findIssues(db, tab, { query: key, ...search }).then((ids) => ids.sort());

      const before = await add('customer', '2026-11-09T23:59:59');
      const first = await add('customer', '2026-11-10T00:00:00', 'failed');
      const last = await add('owner', '2026-11-11T23:59:59', 'expired,failed');
      const after = await add('owner', '2026-11-12T00:00:00', 'error');
      const customerNoDevice = await add('customer', '2026-11-10T12:00:00', null);
      const ownerNoDevice = await add('owner', '2026-11-10T12:00:00', null);

      // 1. 기간은 시작일과 끝일을 모두 포함한다. 한쪽만 골라도 된다
      const days = { from: '2026-11-10', to: '2026-11-11' };
      expect(await find(days)).toEqual([first, last].sort());
      expect(await find({ from: '2026-11-11' })).toEqual([last, after].sort());
      expect(await find({ to: '2026-11-10' })).toEqual([before, first].sort());

      // 2. 받는 사람
      expect(await find({ recipient: 'customer' })).toEqual([before, first].sort());
      expect(await find({ recipient: 'owner' }, 'no_device')).toEqual([ownerNoDevice]);
      expect(await find({ ...days, recipient: 'owner' })).toEqual([last]);

      // 3. 이유: 기기가 여러 대면 하나라도 맞으면 나온다. 기기 없음에는 이유가 없어서 그대로다
      expect(await find({ reason: 'failed' })).toEqual([first, last].sort());
      expect(await find({ reason: 'expired', recipient: 'owner' })).toEqual([last]);
      expect(await find({ reason: 'failed' }, 'no_device')).toEqual(
        [customerNoDevice, ownerNoDevice].sort(),
      );
    });
  });

  it('고를 수 있는 이유마다 그 이유로 보내지 못한 알림만 나온다. 시각이 붙은 표시(보내다 멈춤, 차례를 기다림)도 찾는다', async () => {
    await withRollback(async (tx) => {
      const db = tx as unknown as Db;
      const key = crypto.randomUUID().slice(0, 8);
      const shop = await createTestShop(tx, { name: `이유 샵 ${key}` });
      // 보내기 시작하거나 기다리기 시작한 지 오래된 것만 목록에 나온다
      const longAgo = new Date(NOW.getTime() - 2 * DAY);
      const errorOf: Partial<Record<(typeof ISSUE_REASONS)[number], string>> = {
        stopped: sendingMark(longAgo),
        queued: queuedMark(longAgo),
      };
      const added = new Map<string, string>();
      for (const reason of ISSUE_REASONS) {
        const id = await addNotification(tx, {
          userId: shop.createdBy,
          accountType: 'owner',
          status: 'failed',
          createdAt: longAgo,
          title: reason,
          error: errorOf[reason] ?? reason,
        });
        added.set(reason, id);
      }
      for (const reason of ISSUE_REASONS) {
        expect(await findIssues(db, 'failed', { query: key, reason }), reason).toEqual([
          added.get(reason),
        ]);
      }
    });
  });

  it('처음에는 최근 것부터이고, 표 제목으로 오래된 것부터 본다. 생긴 시각이 같아도 쪽을 넘길 때 겹치거나 빠지지 않는다', async () => {
    await withRollback(async (tx) => {
      const db = tx as unknown as Db;
      const key = crypto.randomUUID().slice(0, 8);
      const shop = await createTestShop(tx, { name: `정렬 샵 ${key}` });
      const add = (createdAt: string) =>
        addNotification(tx, {
          userId: shop.createdBy,
          accountType: 'owner',
          status: 'no_device',
          createdAt: kst(createdAt),
          title: '알림',
        });
      const oldest = await add('2026-11-01T09:00:00');
      const same = [];
      for (let i = 0; i < ADMIN_PAGE_SIZE; i += 1) same.push(await add('2026-11-05T09:00:00'));
      const newest = await add('2026-11-09T09:00:00');
      const total = same.length + 2;
      expect((await countMatchingIssues(db, NOW, { query: key })).no_device).toBe(total);

      const pages = async (direction?: 'asc' | 'desc') => {
        const ids: string[] = [];
        for (const page of [1, 2]) {
          const { rows } = await selectNotificationIssues(db, {
            tab: 'no_device',
            query: key,
            sort: direction && { column: 'created', direction },
            page,
            now: NOW,
            total,
          });
          ids.push(...rows.map((row) => row.notificationId));
        }
        return ids;
      };
      const newestFirst = await pages();
      expect(newestFirst[0]).toBe(newest);
      expect(newestFirst.at(-1)).toBe(oldest);
      expect(newestFirst.slice(1, -1)).toEqual([...same].sort().reverse());
      expect(await pages('desc')).toEqual(newestFirst);
      expect(await pages('asc')).toEqual([...newestFirst].reverse());
    });
  });

  it('알림 하나를 내용 그대로, 받는 사람과 지금 기기 수와 함께 읽는다. 다시 보내서 목록에서 빠진 알림도 열린다', async () => {
    await withRollback(async (tx) => {
      const db = tx as unknown as Db;
      const customer = await createTestCustomer(tx);
      await tx.insert(pushSubscriptions).values({
        userId: customer.userId,
        accountType: 'customer',
        endpoint: `https://push.example/${customer.userId}`,
        p256dh: 'p',
        auth: 'a',
      });
      const body = `${'아주 긴 내용이에요. '.repeat(20)}\n마지막 줄`;
      const base = { userId: customer.userId, accountType: 'customer', createdAt: NOW } as const;
      const failed = await addNotification(tx, {
        ...base,
        status: 'failed',
        title: '예약이 확정됐어요',
        body,
      });
      const other = await addNotification(tx, { ...base, status: 'no_device', title: '다른 알림' });

      const detail = await selectNotificationDetail(db, failed, NOW);
      expect(detail).toEqual({
        notificationId: failed,
        createdAt: NOW,
        recipient: { kind: 'customer', customerId: customer.customerId, name: '테스트 고객' },
        title: '예약이 확정됐어요',
        body,
        status: 'failed',
        error: 'expired',
        readAt: null,
        devices: 1,
        inProgress: false,
      });
      expect(await selectNotificationDetail(db, other, NOW)).toMatchObject({ title: '다른 알림' });

      await tx
        .update(notifications)
        .set({ status: 'sent', error: null })
        .where(eq(notifications.id, failed));
      expect(await selectNotificationDetail(db, failed, NOW)).toMatchObject({
        status: 'sent',
        inProgress: false,
      });
      expect(await selectNotificationDetail(db, crypto.randomUUID(), NOW)).toBeNull();
    });
  });

  it('알림 하나: 지금 보내는 중이거나 차례를 기다리는 알림을 목록과 같은 기준으로 가른다', async () => {
    await withRollback(async (tx) => {
      const db = tx as unknown as Db;
      const customer = await createTestCustomer(tx);
      const inProgress = async (error: string) => {
        const id = await addNotification(tx, {
          userId: customer.userId,
          accountType: 'customer',
          status: 'failed',
          createdAt: NOW,
          title: '예약이 확정됐어요',
          error,
        });
        return (await selectNotificationDetail(db, id, NOW))?.inProgress;
      };
      const before = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000);
      expect(await inProgress(sendingMark(NOW))).toBe(true);
      expect(await inProgress(sendingMark(before(PUSH_SENDING_MINUTES)))).toBe(false);
      expect(await inProgress(queuedMark(NOW))).toBe(true);
      expect(await inProgress(queuedMark(before(PUSH_QUEUE_LATE_MINUTES)))).toBe(false);
    });
  });
});
