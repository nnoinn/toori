// 매니저의 원장님 사정 취소와 합의 후 취소 (S-415, S-409, S-410, MEMBER-23).
// 화면이 부르는 실제 서버 함수를 테스트 DB에서 차례로 부르고, 바깥 서비스와 시각만 가짜(./fakes.ts)로 바꾼다.
// - 매니저가 해도 환불·쿠폰·패널티는 원장님이 할 때와 같다. 디자이너와 다른 샵 매니저는 막힌다
// - 누가 눌렀는지 샵 작업 기록에 남고, 원장님이 하든 매니저가 하든 그 사람을 뺀 샵에 알린다. 패널티 금액은 원장님에게만 적는다
// - 환불이 늦어 정리 작업이 끝내거나 알림 전에 서버가 멈춰도 샵은 알게 된다

import { and, asc, eq } from 'drizzle-orm';
import { afterAll, beforeEach, expect, it, vi } from 'vitest';

import { getDb } from '@/db';
import {
  coupons,
  notifications,
  ownerPenalties,
  owners,
  refunds,
  reservations,
  shopActions,
  shopMembers,
  shops,
} from '@/db/schema';
import { sendMissedBookingAlerts } from '@/server/notifications';
import { getAgreedCancelStatus, requestAgreedCancel } from '@/server/refunds/agreed-cancel';
import { settleRequestedCancel } from '@/server/refunds/finish-cancel';
import { cancelByOwnerFault, previewOwnerFaultCancel } from '@/server/refunds/owner-fault-cancel';
import { readStaleCancels } from '@/server/refunds/refund-store';

import {
  createTestCustomer,
  createTestDesigner,
  createTestReservation,
  createTestShop,
  createTestUser,
} from '../db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../db/test-db';
import { dataOf, flow, paidOnPortOne, resetFlow, runAfterTasks, signIn } from './fakes';

vi.mock('@/db', async () => (await import('./fakes')).fakeDb);
vi.mock('@/lib/request-time', async () => (await import('./fakes')).fakeRequestTime);
vi.mock('@/server/supabase/server', async () => (await import('./fakes')).fakeSupabase);
vi.mock('next/headers', async () => (await import('./fakes')).fakeNextHeaders);
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  ...(await import('./fakes')).fakeNextServer,
}));
vi.mock('@/server/payments/portone', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/server/payments/portone')>()),
  ...(await import('./fakes')).fakePortOne,
}));
vi.mock('@/server/notifications/send-web-push', async () => (await import('./fakes')).fakeWebPush);

const MINUTE = 60_000;
/** 빠진 알림 찾기와 정리 작업은 DB 전체를 본다. 다른 테스트가 남긴 예약과 겹치지 않는 먼 날로 한다 */
const at = (time: string) => new Date(`2031-04-04T${time}:00+09:00`);
const NOW = at('08:00');
const later = (minutes: number) => new Date(NOW.getTime() + minutes * MINUTE);

/** 디자이너 민지의 예약이 두 개 있는 샵. 계정은 원장님, 민지, 취소하는 매니저, 다른 매니저 */
async function setup(tx: TestTx) {
  flow.db = tx;
  flow.now = NOW;
  const shop = await createTestShop(tx, { status: 'approved' });
  const [{ ownerId }] = await tx
    .select({ ownerId: shops.ownerId })
    .from(shops)
    .where(eq(shops.id, shop.shopId));
  const minji = await createTestDesigner(tx, shop.shopId, '민지');
  const addStaff = async (staff: { designerId?: string; isManager?: boolean }) => {
    const userId = await createTestUser(tx);
    const [account] = await tx
      .insert(owners)
      .values({ userId, name: '김민지', phone: '000-0000-0000' })
      .returning({ id: owners.id });
    await tx.insert(shopMembers).values({
      shopId: shop.shopId,
      ownerId: account.id,
      role: 'staff',
      isManager: staff.isManager ?? false,
      designerId: staff.designerId ?? null,
      invitedBy: ownerId,
      joinedAt: new Date('2026-10-25T12:00:00+09:00'),
    });
    return { userId, ownerId: account.id };
  };
  const customer = await createTestCustomer(tx);
  const book = async (start: string, end: string) => {
    const booked = await createTestReservation(
      tx,
      shop,
      customer.customerId,
      start,
      end,
      'confirmed',
      {},
      {
        designerName: '민지',
        designerId: minji,
        startAt: at(start),
        endAt: at(end),
        publishAt: new Date('2031-04-02T12:00:00+09:00'),
      },
    );
    paidOnPortOne(booked.order.paymentId, booked.order.amount, NOW);
    return { id: booked.reservation.id, paymentId: booked.order.paymentId };
  };
  return {
    shopId: shop.shopId,
    customer,
    owner: { userId: shop.createdBy, ownerId },
    designer: await addStaff({ designerId: minji }),
    manager: await addStaff({ isManager: true }),
    otherManager: await addStaff({ isManager: true }),
    first: await book('12:00', '13:00'),
    second: await book('14:00', '15:00'),
  };
}
type Base = Awaited<ReturnType<typeof setup>>;

const codeOf = (result: { ok: boolean; error?: { code: string } }) =>
  result.ok ? 'ok' : result.error!.code;

/** 그 예약에 남은 샵 작업 기록 */
const recordsOf = (tx: TestTx, reservationId: string) =>
  tx
    .select({
      shopId: shopActions.shopId,
      actorOwnerId: shopActions.actorOwnerId,
      actorRole: shopActions.actorRole,
      action: shopActions.action,
      detail: shopActions.detail,
    })
    .from(shopActions)
    .where(eq(shopActions.targetId, reservationId))
    .orderBy(asc(shopActions.actorRole));

/** 원장님 쪽 계정이 받은 알림의 제목과 내용(사람마다). 받지 않은 사람은 빈 목록 */
async function shopInbox(tx: TestTx, base: Base) {
  const rows = await tx
    .select({ userId: notifications.userId, payload: notifications.payload })
    .from(notifications)
    .where(eq(notifications.accountType, 'owner'));
  const of = (person: { userId: string }) =>
    rows
      .filter((row) => row.userId === person.userId)
      .map((row) => {
        const { title, body } = row.payload as { title: string; body: string };
        return `${title} / ${body}`;
      });
  return {
    owner: of(base.owner),
    designer: of(base.designer),
    manager: of(base.manager),
    otherManager: of(base.otherManager),
  };
}

const FAULT = '매니저가 원장님 사정으로 예약을 취소했어요 / 커트 · 4/4(금) 12:00';
/** 매니저가 12:00 예약을 원장님 사정으로 취소했을 때 샵이 받는 알림 */
const FAULT_INBOX = {
  owner: [`${FAULT}. 패널티 5,000원은 정산에서 빼요`],
  designer: [FAULT],
  manager: [],
  otherManager: [FAULT],
};
const NOTHING = { owner: [], designer: [], manager: [], otherManager: [] };
/** 원장님이 직접 취소했을 때 매니저와 그 매물 디자이너가 받는 알림. 패널티 금액은 없다 */
const byOwner = (time: string) => `원장님이 예약을 취소했어요 / 커트 · 4/4(금) ${time}`;
const ownerInbox = (time: string) => ({
  owner: [],
  designer: [byOwner(time)],
  manager: [byOwner(time)],
  otherManager: [byOwner(time)],
});

/** 손님은 취소 알림을 이미 받은 것으로 해 둔다 */
const customerAlerted = (tx: TestTx, userId: string, reservationId: string) =>
  tx.insert(notifications).values({
    userId,
    accountType: 'customer',
    event: 'reservation.owner_fault_cancelled',
    dedupeKey: `reservation.owner_fault_cancelled:customer:${reservationId}`,
    payload: { title: '원장님 사정으로 예약이 취소됐어요', body: '', url: '/' },
    channel: 'web_push',
    status: 'sent',
  });

/** 취소 뒤 남은 돈 기록: 예약, 환불, 보상 쿠폰, 패널티 */
async function moneyOf(tx: TestTx, reservationId: string) {
  const [row] = await tx
    .select({
      status: reservations.status,
      cancelActor: reservations.cancelActor,
      reason: refunds.reason,
      refundStatus: refunds.status,
      refundAmount: refunds.refundAmount,
      penaltyRate: refunds.penaltyRate,
      coupon: coupons.amount,
      couponExpiresAt: coupons.expiresAt,
      shopPenalty: ownerPenalties.amount,
    })
    .from(reservations)
    .leftJoin(refunds, eq(refunds.reservationId, reservations.id))
    .leftJoin(coupons, eq(coupons.sourceReservationId, reservations.id))
    .leftJoin(ownerPenalties, eq(ownerPenalties.reservationId, reservations.id))
    .where(eq(reservations.id, reservationId));
  return row;
}

describeDb('매니저의 예약 취소 (MEMBER-23, 서버 흐름, 실제 DB)', () => {
  beforeEach(resetFlow);
  afterAll(closeTestDb);

  it('원장님 사정 취소: 환불·쿠폰·패널티가 원장님이 할 때와 같고, 누가 했는지 남고, 취소한 사람을 뺀 샵에 알린다', async () => {
    await withRollback(async (tx) => {
      const base = await setup(tx);
      const { shopId, owner, manager, first, second } = base;

      signIn(manager.userId, 'owner');
      expect(dataOf(await previewOwnerFaultCancel(first.id))).toMatchObject({
        cancellable: true,
        refundAmount: 14_000,
        penaltyAmount: 5_000,
      });
      dataOf(await cancelByOwnerFault({ reservationId: first.id }));
      await runAfterTasks();
      expect(await shopInbox(tx, base)).toEqual(FAULT_INBOX);

      // 원장님이 하면 원장님을 뺀 매니저와 그 매물 디자이너에게 알린다(12/29 nnoinn)
      signIn(owner.userId, 'owner');
      dataOf(await cancelByOwnerFault({ reservationId: second.id }));
      await runAfterTasks();
      const inbox = await shopInbox(tx, base);
      expect(inbox.owner).toEqual(FAULT_INBOX.owner);
      expect(inbox.manager).toEqual([byOwner('14:00')]);
      expect(inbox.designer).toHaveLength(2);
      expect(inbox.designer).toEqual(expect.arrayContaining([FAULT, byOwner('14:00')]));
      expect(inbox.otherManager).toHaveLength(2);
      expect(inbox.otherManager).toEqual(expect.arrayContaining([FAULT, byOwner('14:00')]));

      expect(await moneyOf(tx, first.id)).toEqual({
        status: 'cancelled',
        cancelActor: 'owner_fault',
        reason: 'owner_fault',
        refundStatus: 'done',
        refundAmount: 14_000,
        penaltyRate: 0,
        coupon: 3_000,
        couponExpiresAt: expect.any(Date),
        shopPenalty: 5_000,
      });
      expect(await moneyOf(tx, first.id)).toEqual(await moneyOf(tx, second.id));

      const record = {
        shopId,
        action: 'reservation.owner_fault_cancel',
        detail: { requestedAt: NOW.toISOString() },
      };
      expect(await recordsOf(tx, first.id)).toEqual([
        { ...record, actorOwnerId: manager.ownerId, actorRole: 'manager' },
      ]);
      expect(await recordsOf(tx, second.id)).toEqual([
        { ...record, actorOwnerId: owner.ownerId, actorRole: 'owner' },
      ]);
    });
  });

  it('디자이너는 자기 예약이어도 MANAGER_ONLY, 다른 샵 매니저는 있는지도 모른다. 아무것도 바뀌지 않는다', async () => {
    await withRollback(async (tx) => {
      const other = await setup(tx);
      const { designer, first } = await setup(tx);
      const tryAll = async () => ({
        preview: codeOf(await previewOwnerFaultCancel(first.id)),
        cancel: codeOf(await cancelByOwnerFault({ reservationId: first.id })),
        status: codeOf(await getAgreedCancelStatus(first.id)),
        request: codeOf(
          await requestAgreedCancel({ reservationId: first.id, reason: 'style_mismatch' }),
        ),
      });
      const all = (code: string) => ({ preview: code, cancel: code, status: code, request: code });

      signIn(designer.userId, 'owner');
      expect(await tryAll()).toEqual(all('MANAGER_ONLY'));
      signIn(other.manager.userId, 'owner');
      expect(await tryAll()).toEqual(all('RESERVATION_NOT_FOUND'));

      expect(flow.cancels).toEqual([]);
      expect(flow.afterTasks).toEqual([]);
      expect(await recordsOf(tx, first.id)).toEqual([]);
      expect(await moneyOf(tx, first.id)).toMatchObject({ status: 'confirmed', reason: null });
    });
  });

  it('환불이 늦어 정리 작업이 취소를 끝내도 매니저가 했다고 원장님에게 알린다', async () => {
    await withRollback(async (tx) => {
      const base = await setup(tx);
      const { manager, first } = base;
      const paid = flow.payments.get(first.paymentId)!;
      // 포트원이 취소를 받았지만 아직 처리 중이다
      flow.payments.set(first.paymentId, { ...paid, amountTotal: null, cancelInProgress: true });
      signIn(manager.userId, 'owner');
      expect(codeOf(await cancelByOwnerFault({ reservationId: first.id }))).toBe(
        'CANCEL_FINISHING',
      );
      await runAfterTasks();
      expect(await shopInbox(tx, base)).toEqual(NOTHING);

      // 매니저가 다시 눌러도 기록은 한 줄이다
      expect(codeOf(await cancelByOwnerFault({ reservationId: first.id }))).toBe(
        'CANCEL_FINISHING',
      );
      expect(await recordsOf(tx, first.id)).toHaveLength(1);

      flow.payments.set(first.paymentId, {
        ...paid,
        status: 'CANCELLED',
        cancellations: [{ id: 'late-cancel', amount: 14_000, reason: '원장님 사정 취소' }],
      });
      flow.account = null;
      // 정리 작업(sweep-cancels.ts)이 하는 일을 이 예약에만 한다
      const stale = await readStaleCancels(getDb(), {
        requestedBefore: later(20),
        limit: 1000,
        offset: 0,
      });
      const mine = stale.find((request) => request.reservationId === first.id)!;
      expect(await settleRequestedCancel(getDb(), mine, later(30))).toBe('finished');
      await runAfterTasks();
      expect(await shopInbox(tx, base)).toEqual(FAULT_INBOX);
    });
  });

  it('매니저의 환불이 거절된 뒤 원장님이 다시 취소하면 매니저가 아니라 원장님이 했다고 알린다', async () => {
    await withRollback(async (tx) => {
      const base = await setup(tx);
      const { owner, manager, first } = base;
      const paid = flow.payments.get(first.paymentId)!;
      flow.payments.set(first.paymentId, { ...paid, amountTotal: null });
      signIn(manager.userId, 'owner');
      expect(codeOf(await cancelByOwnerFault({ reservationId: first.id }))).toBe('REFUND_FAILED');

      flow.payments.set(first.paymentId, paid);
      flow.now = later(5);
      signIn(owner.userId, 'owner');
      dataOf(await cancelByOwnerFault({ reservationId: first.id }));
      await runAfterTasks();
      expect(await shopInbox(tx, base)).toEqual(ownerInbox('12:00'));
      expect((await recordsOf(tx, first.id)).map((row) => row.actorRole)).toEqual([
        'manager',
        'owner',
      ]);
    });
  });

  it('원장님이 취소하고 알림을 보내기 전에 서버가 멈춰도 다음 작업이 한 번만 보낸다. 직원이 없는 샵은 찾지 않는다', async () => {
    await withRollback(async (tx) => {
      const base = await setup(tx);
      const alone = await setup(tx);
      await tx
        .update(shopMembers)
        .set({ endedAt: NOW, endReason: 'admin' })
        .where(and(eq(shopMembers.shopId, alone.shopId), eq(shopMembers.role, 'staff')));
      for (const { owner, customer, first } of [base, alone]) {
        signIn(owner.userId, 'owner');
        dataOf(await cancelByOwnerFault({ reservationId: first.id }));
        // 손님 알림까지는 갔고 샵 알림을 보내기 전에 멈췄다
        flow.afterTasks = [];
        await customerAlerted(tx, customer.userId, first.id);
      }

      expect(await sendMissedBookingAlerts(getDb(), later(5))).toEqual({ due: 1, failed: 0 });
      expect(await shopInbox(tx, base)).toEqual(ownerInbox('12:00'));
      expect(await shopInbox(tx, alone)).toEqual(NOTHING);
      expect(await sendMissedBookingAlerts(getDb(), later(10))).toEqual({ due: 0, failed: 0 });
      expect(await shopInbox(tx, base)).toEqual(ownerInbox('12:00'));
    });
  });

  it('알림을 보내기 전에 서버가 멈추면 다음 작업이 보내고, 취소한 매니저 때문에 되풀이해서 찾지 않는다', async () => {
    await withRollback(async (tx) => {
      const base = await setup(tx);
      // 매니저 권한이 있는 디자이너가 자기 예약을 취소한다. 디자이너라서 원래는 받을 사람이고, 자기가 했으니 받지 않는다
      await tx
        .update(shopMembers)
        .set({ isManager: true })
        .where(eq(shopMembers.ownerId, base.designer.ownerId));
      signIn(base.designer.userId, 'owner');
      dataOf(await cancelByOwnerFault({ reservationId: base.first.id }));
      // 손님 알림까지는 갔고 샵 알림을 보내기 전에 멈췄다
      flow.afterTasks = [];
      await customerAlerted(tx, base.customer.userId, base.first.id);

      expect(await sendMissedBookingAlerts(getDb(), later(5))).toEqual({ due: 1, failed: 0 });
      expect(await shopInbox(tx, base)).toEqual({
        ...FAULT_INBOX,
        designer: [],
        manager: [FAULT],
      });
      expect(await sendMissedBookingAlerts(getDb(), later(10))).toEqual({ due: 0, failed: 0 });
    });
  });

  it('합의 후 취소 요청: 매니저가 하면 샵에도 알리고, 원장님이 하면 손님에게만 간다. 적은 사유는 기록에 남기지 않는다', async () => {
    await withRollback(async (tx) => {
      const base = await setup(tx);
      const { shopId, owner, manager, first, second } = base;
      const text = '매니저가 합의 후 취소를 요청했어요 / 커트 · 4/4(금) 12:00';

      signIn(manager.userId, 'owner');
      expect(dataOf(await getAgreedCancelStatus(first.id))).toMatchObject({ canRequest: true });
      dataOf(
        await requestAgreedCancel({
          reservationId: first.id,
          reason: 'other',
          reasonText: '손님이 다음에 오기로 했어요',
        }),
      );
      signIn(owner.userId, 'owner');
      dataOf(await requestAgreedCancel({ reservationId: second.id, reason: 'style_mismatch' }));
      await runAfterTasks();

      expect(await shopInbox(tx, base)).toEqual({
        owner: [text],
        designer: [text],
        manager: [],
        otherManager: [text],
      });
      const record = { shopId, action: 'reservation.agreed_cancel_request' };
      expect(await recordsOf(tx, first.id)).toEqual([
        {
          ...record,
          actorOwnerId: manager.ownerId,
          actorRole: 'manager',
          detail: { reason: 'other' },
        },
      ]);
      expect(await recordsOf(tx, second.id)).toEqual([
        {
          ...record,
          actorOwnerId: owner.ownerId,
          actorRole: 'owner',
          detail: { reason: 'style_mismatch' },
        },
      ]);
    });
  });
});
