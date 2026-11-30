// 공지(A-107) 저장·조회를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// 기댓값의 근거: docs/stage3-spec.md A-107, docs/schema-v1.md notices(#616 11/27 제안·11/29 승인),
// 띠는 가장 최근 하나만·닫으면 예전 공지를 대신 띄우지 않음(11/30 강규민 제안)

import { and, count, eq, inArray, isNull } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { customers, notices, notifications, owners, shops } from '@/db/schema';

import { createTestCustomer, createTestShop, createTestUser } from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../tests/db/test-db';
import {
  endNoticeBanner,
  insertNoticeWithInbox,
  readBannerNotice,
  readNoticeDetail,
} from './store';

const NOW = new Date('2099-01-01T01:00:00Z');
const DAY_MS = 24 * 60 * 60 * 1000;

async function ownerUserOf(tx: TestTx, shopId: string) {
  const [row] = await tx
    .select({ ownerId: owners.id, userId: owners.userId })
    .from(shops)
    .innerJoin(owners, eq(owners.id, shops.ownerId))
    .where(eq(shops.id, shopId));
  return row;
}

describeDb('공지 저장·조회 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('공지를 쓰면 탈퇴하지 않은 대상 계정마다 알림함에 "[공지] 제목"이 한 줄씩 들어간다(푸시 없음)', async () => {
    await withRollback(async (tx) => {
      const admin = await createTestUser(tx);
      const customer = await createTestCustomer(tx);
      const goneCustomer = await createTestCustomer(tx);
      await tx
        .update(customers)
        .set({ withdrawnAt: NOW })
        .where(eq(customers.id, goneCustomer.customerId));
      const owner = await ownerUserOf(tx, (await createTestShop(tx)).shopId);
      const goneOwner = await ownerUserOf(tx, (await createTestShop(tx)).shopId);
      await tx.update(owners).set({ withdrawnAt: NOW }).where(eq(owners.id, goneOwner.ownerId));
      const mine = [customer.userId, goneCustomer.userId, owner.userId, goneOwner.userId];

      const [{ activeCustomers }] = await tx
        .select({ activeCustomers: count() })
        .from(customers)
        .where(isNull(customers.withdrawnAt));
      const [{ activeOwners }] = await tx
        .select({ activeOwners: count() })
        .from(owners)
        .where(isNull(owners.withdrawnAt));

      const saved = await insertNoticeWithInbox(tx, {
        title: '점검 안내',
        body: '12월 6일 새벽에\n\n점검해요',
        audience: 'all',
        bannerDays: 7,
        createdBy: admin,
        now: NOW,
      });
      expect(saved.inboxCount).toBe(activeCustomers + activeOwners);

      const [notice] = await tx.select().from(notices).where(eq(notices.id, saved.noticeId));
      expect(notice).toMatchObject({
        title: '점검 안내',
        audience: 'all',
        createdBy: admin,
        bannerEndsAt: new Date(NOW.getTime() + 7 * DAY_MS),
      });

      const rows = await tx
        .select({
          userId: notifications.userId,
          accountType: notifications.accountType,
          event: notifications.event,
          channel: notifications.channel,
          dedupeKey: notifications.dedupeKey,
          payload: notifications.payload,
          status: notifications.status,
          readAt: notifications.readAt,
        })
        .from(notifications)
        .where(and(inArray(notifications.userId, mine), eq(notifications.event, 'notice.posted')));
      const id = saved.noticeId;
      expect(rows.sort((a, b) => a.accountType.localeCompare(b.accountType))).toEqual([
        {
          userId: customer.userId,
          accountType: 'customer',
          event: 'notice.posted',
          channel: 'web_push',
          dedupeKey: `notice.posted:${id}:customer:${customer.userId}`,
          payload: {
            title: '[공지] 점검 안내',
            body: '12월 6일 새벽에 점검해요',
            url: `/notices/${id}`,
          },
          status: 'inbox_only',
          readAt: null,
        },
        {
          userId: owner.userId,
          accountType: 'owner',
          event: 'notice.posted',
          channel: 'web_push',
          dedupeKey: `notice.posted:${id}:owner:${owner.userId}`,
          payload: {
            title: '[공지] 점검 안내',
            body: '12월 6일 새벽에 점검해요',
            url: `/owner/notices/${id}`,
          },
          status: 'inbox_only',
          readAt: null,
        },
      ]);

      // 고객만·원장님만 공지는 그 계정에게만 간다
      for (const [audience, expected] of [
        ['customer', [customer.userId]],
        ['owner', [owner.userId]],
      ] as const) {
        const only = await insertNoticeWithInbox(tx, {
          title: '대상 공지',
          body: '본문',
          audience,
          bannerDays: 1,
          createdBy: admin,
          now: NOW,
        });
        const reached = await tx
          .select({ userId: notifications.userId, accountType: notifications.accountType })
          .from(notifications)
          .where(
            and(
              inArray(notifications.userId, mine),
              eq(
                notifications.dedupeKey,
                `notice.posted:${only.noticeId}:${audience}:${expected[0]}`,
              ),
            ),
          );
        expect(reached).toEqual([{ userId: expected[0], accountType: audience }]);
        const others = await tx
          .select({ accountType: notifications.accountType })
          .from(notifications)
          .where(
            and(
              inArray(notifications.userId, mine),
              eq(notifications.event, 'notice.posted'),
              inArray(notifications.accountType, [audience === 'customer' ? 'owner' : 'customer']),
            ),
          );
        // 다른 계정 종류에는 첫 전체 공지 한 줄만 있다
        expect(others).toHaveLength(1);
        expect(only.inboxCount).toBe(audience === 'customer' ? activeCustomers : activeOwners);
      }
    });
  });

  it('띠는 대상이 맞고 끝나지 않은 공지 중 가장 최근 하나이고, 그 공지를 닫았으면 띠가 없다', async () => {
    await withRollback(async (tx) => {
      const admin = await createTestUser(tx);
      const write = async (audience: 'all' | 'customer' | 'owner', minutesAgo: number) => {
        const { noticeId } = await insertNoticeWithInbox(tx, {
          title: `${audience} 공지`,
          body: '본문',
          audience,
          bannerDays: 7,
          createdBy: admin,
          now: NOW,
        });
        // 한 트랜잭션 안이라 쓴 시각이 같아서 순서를 직접 정한다
        await tx
          .update(notices)
          .set({ createdAt: new Date(NOW.getTime() - minutesAgo * 60_000) })
          .where(eq(notices.id, noticeId));
        return noticeId;
      };
      const forAll = await write('all', 30);
      const forCustomer = await write('customer', 20);
      const forOwner = await write('owner', 10);
      expect(await endNoticeBanner(tx, { noticeId: forOwner, now: NOW })).toBe('ended');

      const banner = (account: 'customer' | 'owner', dismissed: string[] = [], now = NOW) =>
        readBannerNotice(tx, { account, now, dismissed });
      expect(await banner('customer')).toEqual({ id: forCustomer, title: 'customer 공지' });
      // 원장님 공지는 내려서 전체 공지가 보인다
      expect(await banner('owner')).toEqual({ id: forAll, title: 'all 공지' });
      // 가장 최근 공지를 닫으면 겹치는 예전 공지를 대신 띄우지 않는다
      expect(await banner('customer', [forCustomer])).toBeNull();
      expect(await banner('customer', [forAll])).toEqual({
        id: forCustomer,
        title: 'customer 공지',
      });
      // 기간이 끝나면 띠가 없다
      expect(await banner('customer', [], new Date(NOW.getTime() + 7 * DAY_MS))).toBeNull();
    });
  });

  it('띠 내리기는 한 번만 되고, 본문은 대상 계정 종류만 띠가 끝난 뒤에도 읽는다', async () => {
    await withRollback(async (tx) => {
      const admin = await createTestUser(tx);
      const { noticeId } = await insertNoticeWithInbox(tx, {
        title: '원장님 공지',
        body: '첫 줄\n둘째 줄',
        audience: 'owner',
        bannerDays: 3,
        createdBy: admin,
        now: NOW,
      });
      expect(await endNoticeBanner(tx, { noticeId, now: NOW })).toBe('ended');
      expect(await endNoticeBanner(tx, { noticeId, now: NOW })).toBe('already_ended');
      expect(await endNoticeBanner(tx, { noticeId: crypto.randomUUID(), now: NOW })).toBe(
        'not_found',
      );
      const [ended] = await tx
        .select({ bannerEndsAt: notices.bannerEndsAt })
        .from(notices)
        .where(eq(notices.id, noticeId));
      expect(ended.bannerEndsAt).toEqual(NOW);

      expect(await readNoticeDetail(tx, { noticeId, account: 'owner' })).toMatchObject({
        id: noticeId,
        title: '원장님 공지',
        body: '첫 줄\n둘째 줄',
        audience: 'owner',
      });
      expect(await readNoticeDetail(tx, { noticeId, account: 'customer' })).toBeNull();
    });
  });
});
