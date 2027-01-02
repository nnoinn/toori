// 운영자가 같은 건을 동시에 두 번 처리할 때(두 번 누름, 창 두 개)를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다(3-1 점검 56·57번).
// 입점 승인·반려, 이의제기 결론, 원장님 사정 취소로 바꾸기, 알림 보내기, 환불 [다시 시도]와 정리 작업이 겹칠 때를 본다.
// 방문·노쇼는 visit-concurrency, 취소 환불은 refund-concurrency가 본다.
// 연결이 둘 이상이고 데이터가 저장(커밋)돼 있어야 해서, 따로 둔 DB(connectCommittedDb)에 저장하고 끝에 지운다.
// 운영자 기록은 지울 수 없어서(#372) 이 테스트의 운영자 한 명과 그 기록만 그 DB에 남는다.

import { eq, inArray } from 'drizzle-orm';
import { authUsers } from 'drizzle-orm/supabase';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

import type { getDb } from '@/db';
import {
  adminActions,
  agreedCancelRequests,
  customers,
  disputes,
  menus,
  notifications,
  orders,
  owners,
  profiles,
  refunds,
  reservations,
  shops,
  slots,
} from '@/db/schema';

import {
  createTestCustomer,
  createTestReservation,
  createTestShop,
  createTestUser,
  seenShop,
  type TestShop,
} from '../../../tests/db/fixtures';
import { type CommittedDb, connectCommittedDb, describeDb } from '../../../tests/db/test-db';

const state = vi.hoisted(() => ({ lookup: null as unknown }));

vi.mock('next/server', () => ({ after: () => {} }));
// 취소가 끝난 뒤의 알림은 여기서 보지 않는다(알림 기록이 남으면 지울 것이 늘어난다)
vi.mock('@/server/notifications/alerts', () => ({
  notifyAgreedCancelResult: () => {},
  notifyOwnerFaultCancelled: () => {},
  notifyReservationCancelled: () => {},
}));
vi.mock('@/server/payments/portone', async (original) => ({
  ...(await original<typeof import('@/server/payments/portone')>()),
  getPortOnePayment: async () => state.lookup,
}));

const { readDisputeToResolve, resolveDisputeInTx } = await import('@/server/disputes/admin-store');
const { startOwnerFaultChange } = await import('@/server/refunds/dispute-owner-fault-store');
const { settleRequestedCancel } = await import('@/server/refunds/finish-cancel');
const { insertAgreedCancelRequest, markAgreedCancelRequest } =
  await import('@/server/refunds/agreed-cancel-store');
const { readStaleCancels, requestCancelRefund } = await import('@/server/refunds/refund-store');
const { reviewShop } = await import('@/server/shops/review-store');
const { deliverTargetNotification } = await import('@/server/target-notify/deliver');

type Db = ReturnType<typeof getDb>;

const NOW = new Date('2026-11-01T20:00:00+09:00');
const REPEAT = 5;

describeDb('운영자 버튼을 동시에 두 번 (실제 DB, 연결 여러 개)', () => {
  let db: CommittedDb;
  let shop: TestShop;
  const made = { userIds: [] as string[], shopIds: [] as string[], customerId: '', adminId: '' };

  const newShop = async (values: Partial<typeof shops.$inferInsert>) => {
    const created = await db.transaction((tx) =>
      createTestShop(tx, {
        location: { lng: 128.6014, lat: 35.8714 },
        sido: '대구',
        sigungu: '동시테스트구',
        ...values,
      }),
    );
    made.userIds.push(created.createdBy);
    made.shopIds.push(created.shopId);
    return created;
  };
  const actionsOf = (targetId: string) =>
    db
      .select({ action: adminActions.action, memo: adminActions.memo })
      .from(adminActions)
      .where(eq(adminActions.targetId, targetId));

  beforeAll(async () => {
    db = connectCommittedDb();
    made.adminId = await db.transaction((tx) => createTestUser(tx));
    shop = await newShop({ status: 'approved', name: '[동시 테스트] 운영자 버튼 샵' });
    const customer = await db.transaction((tx) => createTestCustomer(tx));
    made.customerId = customer.customerId;
    made.userIds.push(customer.userId);
  });

  afterAll(async () => {
    if (!db) return;
    await db.transaction(async (tx) => {
      await tx
        .delete(notifications)
        .where(inArray(notifications.userId, [...made.userIds, made.adminId]));
      const booked = await tx
        .select({ id: reservations.id, orderId: reservations.orderId })
        .from(reservations)
        .where(eq(reservations.customerId, made.customerId));
      if (booked.length > 0) {
        const ids = booked.map((row) => row.id);
        const orderIds = booked.map((row) => row.orderId);
        await tx.delete(disputes).where(inArray(disputes.reservationId, ids));
        await tx
          .delete(agreedCancelRequests)
          .where(inArray(agreedCancelRequests.reservationId, ids));
        await tx.delete(refunds).where(inArray(refunds.orderId, orderIds));
        await tx.delete(reservations).where(inArray(reservations.id, ids));
        await tx.delete(orders).where(inArray(orders.id, orderIds));
      }
      await tx.delete(slots).where(inArray(slots.shopId, made.shopIds));
      await tx.delete(menus).where(inArray(menus.shopId, made.shopIds));
      await tx.delete(shops).where(inArray(shops.id, made.shopIds));
      await tx.delete(owners).where(inArray(owners.userId, made.userIds));
      await tx.delete(customers).where(eq(customers.id, made.customerId));
      await tx.delete(profiles).where(inArray(profiles.id, made.userIds));
      await tx.delete(authUsers).where(inArray(authUsers.id, made.userIds));
    });
    await db.$client.end();
  });

  it('입점 승인과 반려를 동시에 누르면 하나만 되고, 늦은 쪽은 ALREADY_REVIEWED이며 기록은 한 줄이다', async () => {
    for (let round = 0; round < REPEAT; round++) {
      const { shopId } = await newShop({ status: 'pending' });
      const target = { shopId, adminId: made.adminId, seen: await seenShop(db, shopId) };
      const results = await Promise.all([
        db.transaction((tx) => reviewShop(tx, { ...target, decision: 'approve' })),
        db.transaction((tx) => reviewShop(tx, { ...target, decision: 'reject', reason: '흐려요' })),
      ]);
      expect(results.map((result) => (result.ok ? 'ok' : result.error.code)).sort()).toEqual([
        'ALREADY_REVIEWED',
        'ok',
      ]);
      const [row] = await db
        .select({ status: shops.status })
        .from(shops)
        .where(eq(shops.id, shopId));
      expect((await actionsOf(shopId)).map(({ action }) => action)).toEqual([
        row.status === 'approved' ? 'shop.approve' : 'shop.reject',
      ]);
    }
  });

  it('이의제기 결론을 동시에 적으면 늦은 쪽은 이미 결론이 난 것을 보고, 결론과 기록은 하나다', async () => {
    for (let round = 0; round < REPEAT; round++) {
      const hour = String(10 + round).padStart(2, '0');
      const disputeId = await db.transaction(async (tx) => {
        const { reservation } = await createTestReservation(
          tx,
          shop,
          made.customerId,
          `${hour}:00`,
          `${hour}:30`,
          'completed',
          { visitResult: 'visited' },
        );
        const [row] = await tx
          .insert(disputes)
          .values({
            reservationId: reservation.id,
            type: 'after_start',
            content: '동시 테스트',
            status: 'open',
            channel: 'app',
            receivedAt: NOW,
          })
          .returning({ id: disputes.id });
        return row.id;
      });
      const resolve = (memo: string) =>
        db.transaction(async (tx) => {
          const dispute = await readDisputeToResolve(tx, disputeId);
          if (dispute?.status !== 'open') return 'late';
          await resolveDisputeInTx(tx, {
            dispute,
            outcome: 'no_change',
            memo,
            adminId: made.adminId,
            now: NOW,
          });
          return memo;
        });
      const results = await Promise.all([resolve('첫째 창'), resolve('둘째 창')]);
      const winner = results.find((result) => result !== 'late');
      expect(results.filter((result) => result === 'late')).toHaveLength(1);
      const [row] = await db
        .select({ result: disputes.result })
        .from(disputes)
        .where(eq(disputes.id, disputeId));
      expect(row.result).toBe(winner);
      expect(await actionsOf(disputeId)).toEqual([
        { action: 'dispute.resolve', memo: `no_change: ${winner}` },
      ]);
    }
  });

  it('[원장님 사정 취소로 바꿈]을 두 창에서 누르거나 다른 결론과 동시에 눌러도 하나만 시작하고, 환불 기록은 많아야 한 줄이다', async () => {
    for (let round = 0; round < REPEAT; round++) {
      const hour = String(16 + round).padStart(2, '0');
      const { disputeId, reservationId } = await db.transaction(async (tx) => {
        const { reservation } = await createTestReservation(
          tx,
          shop,
          made.customerId,
          `${hour}:00`,
          `${hour}:30`,
          'completed',
          { visitResult: 'visited' },
        );
        const [row] = await tx
          .insert(disputes)
          .values({
            reservationId: reservation.id,
            type: 'after_start',
            content: '동시 테스트',
            status: 'open',
            channel: 'app',
            receivedAt: NOW,
          })
          .returning({ id: disputes.id });
        return { disputeId: row.id, reservationId: reservation.id };
      });
      const change = async (memo: string) => {
        const started = await startOwnerFaultChange(db as unknown as Db, {
          disputeId,
          reservationId,
          memo,
          adminId: made.adminId,
          now: NOW,
        });
        return typeof started === 'string' ? started : 'started';
      };
      const resolve = () =>
        db.transaction(async (tx) => {
          const dispute = await readDisputeToResolve(tx, disputeId);
          if (dispute?.status !== 'open' || dispute.ownerFaultInProgress) return 'blocked';
          await resolveDisputeInTx(tx, {
            dispute,
            outcome: 'no_change',
            memo: '그대로 둠',
            adminId: made.adminId,
            now: NOW,
          });
          return 'resolved';
        });
      const [first, second, other] = await Promise.all([
        change('첫째 창'),
        change('둘째 창'),
        resolve(),
      ]);
      const requested = await db
        .select({ status: refunds.status })
        .from(refunds)
        .where(eq(refunds.reservationId, reservationId));
      const actions = (await actionsOf(disputeId)).map(({ action }) => action);
      if (other === 'resolved') {
        expect([first, second]).toEqual(['ALREADY_RESOLVED', 'ALREADY_RESOLVED']);
        expect(requested).toEqual([]);
        expect(actions).toEqual(['dispute.resolve']);
      } else {
        expect([first, second].sort()).toEqual(['REFUND_IN_PROGRESS', 'started']);
        expect(requested).toEqual([{ status: 'requested' }]);
        expect(actions).toEqual(['dispute.owner_fault_cancel']);
      }
    }
  });

  it('알림 [보내기]를 같은 번호로 동시에 눌러도 한 사람에게 한 번만 가고 기록도 한 줄이다. 새 번호면 다시 간다', async () => {
    const userIds = [shop.createdBy, made.adminId];
    // 두 번째 보내기에서만 늘어난 사람
    const extraUserId = made.userIds[1];
    const notice = {
      audience: 'owner' as const,
      kind: 'info' as const,
      regionCodes: [],
      categories: [],
      accountIds: null,
      title: '동시 테스트',
      body: '본문',
      url: null,
    };
    const inbox = () =>
      db
        .select({ userId: notifications.userId })
        .from(notifications)
        .where(inArray(notifications.userId, userIds));
    for (let round = 1; round <= REPEAT; round++) {
      const sendId = crypto.randomUUID();
      const send = (ids = userIds) =>
        deliverTargetNotification(db as unknown as Db, {
          adminId: made.adminId,
          notice,
          userIds: ids,
          sendId,
        });
      const results = await Promise.all([send(), send()]);
      expect(results.filter((result) => result === null)).toHaveLength(1);
      expect(results.find((result) => result !== null)).toMatchObject({ sendId, count: 2 });
      // 나중에 다시 눌렀는데 그 사이 받을 사람이 한 명 늘었어도, 새 사람에게만 몰래 보내지 않는다
      expect(await send([...userIds, extraUserId])).toBeNull();
      expect(await inbox()).toHaveLength(round * userIds.length);
      expect(await actionsOf(sendId)).toHaveLength(1);
    }
    expect(
      await db
        .select({ id: notifications.id })
        .from(notifications)
        .where(eq(notifications.userId, extraUserId)),
    ).toEqual([]);
  });

  it('합의 후 취소의 환불을 두 곳에서 동시에 정리해도 둘 다 finished이고, 끝난 합의 요청이 다시 답 기다림이 되지 않는다', async () => {
    state.lookup = {
      ok: true,
      payment: {
        status: 'PARTIAL_CANCELLED',
        cancellations: [{ id: 'c-1', amount: 7_000 }],
        cancelInProgress: false,
      },
    };
    for (let round = 0; round < REPEAT; round++) {
      const hour = 10 + round;
      const reservationId = await db.transaction(async (tx) => {
        const { reservation, order } = await createTestReservation(
          tx,
          shop,
          made.customerId,
          `${hour}:30`,
          `${hour + 1}:00`,
          'confirmed',
        );
        const asked = await insertAgreedCancelRequest(tx as unknown as Db, {
          reservationId: reservation.id,
          requestedBy: shop.createdBy,
          reason: 'style_mismatch',
          reasonText: null,
          requestedAt: NOW,
          expiresAt: new Date(NOW.getTime() + 24 * 60 * 60 * 1000),
        });
        await markAgreedCancelRequest(tx as unknown as Db, {
          requestId: asked.requestId,
          now: NOW,
        });
        await requestCancelRefund(tx, {
          reservationId: reservation.id,
          orderId: order.id,
          reason: 'agreed_cancel',
          band: null,
          penaltyRate: 50,
          refundAmount: 7_000,
          penaltyAmount: 7_000,
          requestedAt: NOW,
        });
        return reservation.id;
      });
      const later = new Date(NOW.getTime() + 10 * 60 * 1000);
      const [request] = await readStaleCancels(db as unknown as Db, {
        requestedBefore: later,
        limit: 1,
        reservationId,
      });
      const settle = () => settleRequestedCancel(db as unknown as Db, request, later);
      expect(await Promise.all([settle(), settle()])).toEqual(['finished', 'finished']);

      const asked = await db
        .select({ status: agreedCancelRequests.status })
        .from(agreedCancelRequests)
        .where(eq(agreedCancelRequests.reservationId, reservationId));
      expect(asked).toEqual([{ status: 'agreed' }]);
      const refunded = await db
        .select({ status: refunds.status, amount: refunds.refundAmount })
        .from(refunds)
        .where(eq(refunds.reservationId, reservationId));
      expect(refunded).toEqual([{ status: 'done', amount: 7_000 }]);
    }
  });
});
