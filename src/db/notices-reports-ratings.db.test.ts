// 공지·신고·별점(마이그레이션 0025, #616)을 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// - 공지: 대상은 전체·고객만·원장님만, 제목·본문은 빈 글자가 아니다. 알림 결과에 inbox_only(알림함에만)가 있다(A-107)
// - 신고: 매물·시간대 중 하나 이하, 기타는 메모 필수, 같은 고객은 같은 대상(매물·시간대·샵)을 한 번만, 처리 칸은 같이(C-311·A-111)
// - 별점: 예약 하나에 하나, 1~5(C-508)

import { DrizzleQueryError, eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { notices, notifications, reports, reservationRatings, slotWindows } from '@/db/schema';

import {
  createTestCustomer,
  createTestReservation,
  createTestShop,
  createTestUser,
  type TestShop,
} from '../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../tests/db/test-db';

const at = (hm: string) => new Date(`2026-11-01T${hm}:00+09:00`);

/** savepoint 안에서 돌려 실패한 DB 오류를 돌려준다. 성공하면 undefined */
async function failure(tx: TestTx, run: (t: TestTx) => Promise<unknown>): Promise<unknown> {
  try {
    await tx.transaction(async (t) => {
      await run(t);
    });
  } catch (error) {
    return error instanceof DrizzleQueryError ? error.cause : error;
  }
  return undefined;
}

const notice = (createdBy: string, extra: Partial<typeof notices.$inferInsert> = {}) => ({
  title: '설 연휴 정산 안내',
  body: '설 연휴에는 정산이 하루 늦어져요.',
  audience: 'all',
  bannerEndsAt: at('23:00'),
  createdBy,
  ...extra,
});

/** 게시중 시간대 하나 */
async function addWindow(tx: TestTx, shop: TestShop) {
  const [window] = await tx
    .insert(slotWindows)
    .values({
      shopId: shop.shopId,
      startAt: at('14:00'),
      endAt: at('17:00'),
      publishAt: new Date('2026-10-30T10:00:00+09:00'),
      status: 'published',
      createdBy: shop.createdBy,
    })
    .returning({ id: slotWindows.id });
  return window.id;
}

describeDb('공지·신고·별점 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('공지는 대상이 정해진 값이고 제목·본문이 비어 있지 않으며, 알림함에만 넣는 알림 결과(inbox_only)를 남길 수 있다', async () => {
    await withRollback(async (tx) => {
      const adminId = await createTestUser(tx);

      expect(
        await failure(tx, (t) => t.insert(notices).values(notice(adminId, { audience: 'guest' }))),
      ).toMatchObject({ code: '23514', constraint_name: 'notices_audience_check' });
      expect(
        await failure(tx, (t) => t.insert(notices).values(notice(adminId, { title: '  ' }))),
      ).toMatchObject({ code: '23514', constraint_name: 'notices_text_check' });
      expect(
        await failure(tx, (t) => t.insert(notices).values(notice(adminId, { body: '' }))),
      ).toMatchObject({ code: '23514', constraint_name: 'notices_text_check' });

      const saved = await tx
        .insert(notices)
        .values([
          notice(adminId),
          notice(adminId, { audience: 'customer' }),
          notice(adminId, { audience: 'owner' }),
        ])
        .returning({ audience: notices.audience });
      expect(saved.map((row) => row.audience)).toEqual(['all', 'customer', 'owner']);

      const receiver = await createTestUser(tx);
      await tx.insert(notifications).values({
        userId: receiver,
        accountType: 'customer',
        event: 'notice.posted',
        channel: 'web_push',
        dedupeKey: `notice:test:${receiver}:customer`,
        payload: { title: '[공지] 설 연휴 정산 안내', body: '', url: '/' },
        status: 'inbox_only',
      });
      expect(
        await failure(tx, (t) =>
          t.insert(notifications).values({
            userId: receiver,
            accountType: 'customer',
            event: 'notice.posted',
            channel: 'web_push',
            dedupeKey: `notice:test2:${receiver}:customer`,
            payload: { title: '[공지]', body: '', url: '/' },
            status: 'skipped',
          }),
        ),
      ).toMatchObject({ code: '23514', constraint_name: 'notifications_status_check' });
    });
  });

  it('신고는 매물·시간대 중 하나 이하를 가리키고, 기타는 메모가 있어야 하며, 처리 칸은 같이 채운다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const { customerId } = await createTestCustomer(tx);
      const { slot } = await createTestReservation(
        tx,
        shop,
        customerId,
        '10:00',
        '11:00',
        'confirmed',
      );
      const windowId = await addWindow(tx, shop);
      const adminId = await createTestUser(tx);
      const base = { customerId, shopId: shop.shopId, reason: 'fake_info' };

      expect(
        await failure(tx, (t) => t.insert(reports).values({ ...base, slotId: slot.id, windowId })),
      ).toMatchObject({ code: '23514', constraint_name: 'reports_target_check' });
      expect(
        await failure(tx, (t) => t.insert(reports).values({ ...base, reason: 'other' })),
      ).toMatchObject({ code: '23514', constraint_name: 'reports_memo_check' });
      expect(
        await failure(tx, (t) =>
          t.insert(reports).values({ ...base, reason: 'other', memo: '   ' }),
        ),
      ).toMatchObject({ code: '23514', constraint_name: 'reports_memo_check' });
      expect(
        await failure(tx, (t) => t.insert(reports).values({ ...base, reason: 'spam' })),
      ).toMatchObject({ code: '23514', constraint_name: 'reports_reason_check' });
      // 처리했다고 하면서 처리한 운영자·때가 비었거나, 확인 중인데 처리 칸이 찼으면 막힌다
      expect(
        await failure(tx, (t) => t.insert(reports).values({ ...base, status: 'actioned' })),
      ).toMatchObject({ code: '23514', constraint_name: 'reports_handled_check' });
      expect(
        await failure(tx, (t) =>
          t.insert(reports).values({ ...base, handledBy: adminId, handledAt: at('12:00') }),
        ),
      ).toMatchObject({ code: '23514', constraint_name: 'reports_handled_check' });
      expect(
        await failure(tx, (t) =>
          t.insert(reports).values({ ...base, status: 'dismissed', handledAt: at('12:00') }),
        ),
      ).toMatchObject({ code: '23514', constraint_name: 'reports_handled_check' });

      const saved = await tx
        .insert(reports)
        .values([
          { ...base, slotId: slot.id },
          { ...base, windowId, reason: 'undisclosed_extra_charge' },
          { ...base, reason: 'other', memo: '사진과 다른 매장이에요' },
          {
            ...base,
            slotId: null,
            customerId: (await createTestCustomer(tx)).customerId,
            status: 'actioned',
            handledBy: adminId,
            handledAt: at('12:00'),
          },
        ])
        .returning({ status: reports.status });
      expect(saved.map((row) => row.status)).toEqual(['open', 'open', 'open', 'actioned']);
    });
  });

  it('같은 고객은 같은 매물·시간대·샵을 한 번만 신고하고, 대상이 다르거나 다른 고객이면 신고할 수 있다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const { customerId } = await createTestCustomer(tx);
      const other = await createTestCustomer(tx);
      const { slot } = await createTestReservation(
        tx,
        shop,
        customerId,
        '10:00',
        '11:00',
        'confirmed',
      );
      const windowId = await addWindow(tx, shop);
      const base = { customerId, shopId: shop.shopId, reason: 'offensive' };
      await tx
        .insert(reports)
        .values([{ ...base, slotId: slot.id }, { ...base, windowId }, { ...base }]);

      expect(
        await failure(tx, (t) =>
          t.insert(reports).values({ ...base, slotId: slot.id, reason: 'price_inflation' }),
        ),
      ).toMatchObject({ code: '23505', constraint_name: 'reports_customer_slot_unique' });
      expect(
        await failure(tx, (t) => t.insert(reports).values({ ...base, windowId })),
      ).toMatchObject({ code: '23505', constraint_name: 'reports_customer_window_unique' });
      expect(await failure(tx, (t) => t.insert(reports).values({ ...base }))).toMatchObject({
        code: '23505',
        constraint_name: 'reports_customer_shop_unique',
      });

      // 다른 고객은 같은 대상을 모두 신고할 수 있다
      await tx.insert(reports).values([
        { ...base, customerId: other.customerId, slotId: slot.id },
        { ...base, customerId: other.customerId, windowId },
        { ...base, customerId: other.customerId },
      ]);
      const rows = await tx
        .select({ customerId: reports.customerId })
        .from(reports)
        .where(eq(reports.shopId, shop.shopId));
      expect(rows).toHaveLength(6);
    });
  });

  it('별점은 예약 하나에 하나이고 1~5만 받는다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const { customerId } = await createTestCustomer(tx);
      const { reservation } = await createTestReservation(
        tx,
        shop,
        customerId,
        '10:00',
        '11:00',
        'completed',
      );
      const reservationId = reservation.id;

      for (const score of [0, 6]) {
        expect(
          await failure(tx, (t) => t.insert(reservationRatings).values({ reservationId, score })),
        ).toMatchObject({ code: '23514', constraint_name: 'reservation_ratings_score_check' });
      }
      await tx.insert(reservationRatings).values({ reservationId, score: 5 });
      expect(
        await failure(tx, (t) => t.insert(reservationRatings).values({ reservationId, score: 1 })),
      ).toMatchObject({ code: '23505', constraint_name: 'reservation_ratings_pkey' });

      const { reservation: second } = await createTestReservation(
        tx,
        shop,
        customerId,
        '12:00',
        '13:00',
        'completed',
      );
      await tx.insert(reservationRatings).values({ reservationId: second.id, score: 1 });
      const rows = await tx
        .select({ score: reservationRatings.score })
        .from(reservationRatings)
        .where(eq(reservationRatings.reservationId, second.id));
      expect(rows).toEqual([{ score: 1 }]);
    });
  });
});
