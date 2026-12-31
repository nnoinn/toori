// FLOW-09 시작한 뒤에 확인된 원장님 사정 취소(docs/test-scenarios.md 16장, A-104): 이의제기 → 운영자가 [원장님 사정 취소로 바꿈].
// 서버 흐름 테스트(②): 화면이 부르는 실제 서버 함수를 테스트 DB에서 차례로 부르고, 바깥 서비스와 시각만 가짜(./fakes.ts)로 바꾼다.
// 기댓값은 규칙 문서의 문장 그대로다(CLAUDE.md 핵심 규칙 '원장님 사정으로 예약을 취소', 12/29 nnoinn 결정).
// - 결제금액 100% 환불(이미 돌려준 옵션 금액은 뺀다), 쓴 쿠폰 돌려주기, 3,000원 쿠폰, 원장님 패널티 5,000원, 정산 0원
// - 방문·노쇼로 처리된 예약도 바꾸고 그 기록은 남긴다. 손님이 먼저 취소한 예약, 정산에 묶인 예약은 막는다
// - 환불이 늦으면 정리 작업이 끝내고, 이의제기 결론은 시작한 운영자와 메모로 저절로 기록된다

import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeEach, expect, it, vi } from 'vitest';

import { getDb } from '@/db';
import {
  adminActions,
  coupons,
  disputes,
  notifications,
  orders,
  ownerPenalties,
  owners,
  profiles,
  refunds,
  reservations,
  settlementItems,
  settlements,
  shopMembers,
  slots,
} from '@/db/schema';
import type { VisitResult } from '@/db/schema/payments';
import { resolveDispute } from '@/server/disputes/admin';
import { sendMissedBookingAlerts } from '@/server/notifications';
import { changeToOwnerFault, previewOwnerFaultChange } from '@/server/refunds/dispute-owner-fault';
import { settleRequestedCancel } from '@/server/refunds/finish-cancel';
import { readStaleCancels } from '@/server/refunds/refund-store';
import { runSettlementBatch } from '@/server/settlements/batch';
import { getSettlementItems } from '@/server/settlements/get-settlement-items';
import { readSameTimeReopen } from '@/server/slots/same-time';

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
/** 정리 작업·정산 묶기·빠진 알림 찾기는 DB 전체를 본다. 다른 테스트가 남긴 예약과 겹치지 않는 먼 날로 한다(2031-05-09는 금요일) */
const START = new Date('2031-05-09T12:00:00+09:00');
const VISIT_AT = new Date('2031-05-09T13:30:00+09:00');
const DISPUTE_AT = new Date('2031-05-10T10:00:00+09:00');
const NOW = new Date('2031-05-12T10:00:00+09:00');
/** 다음 지급일 5/15(목) 새벽 정산 묶기 */
const PAYOUT_RUN = new Date('2031-05-15T00:30:00+09:00');
const COUPON_EXPIRES_AT = new Date('2031-06-30T23:59:59+09:00');
const later = (minutes: number) => new Date(NOW.getTime() + minutes * MINUTE);

const MEMO = '5/9 샵이 닫혀 있었던 것을 원장님이 확인';
const SHOP_TITLE = '이의제기를 확인해 원장님 사정 취소로 바꿨어요 / 커트 · 5/9(금) 12:00';

/**
 * 판매가 14,000원 + 옵션 10,000원 − 쿠폰 3,000원 = 21,000원을 결제한 예약에 확인 중인 이의제기가 있다.
 * optionRefunded면 하지 않은 옵션 10,000원을 방문 처리 때 이미 돌려줬다
 */
async function setup(
  tx: TestTx,
  {
    visitResult = 'visited',
    optionRefunded = false,
  }: { visitResult?: VisitResult | null; optionRefunded?: boolean } = {},
) {
  flow.db = tx;
  flow.now = NOW;
  const shop = await createTestShop(tx, { status: 'approved' });
  const designerId = await createTestDesigner(tx, shop.shopId, '민지');
  const [owner] = await tx.select().from(owners).where(eq(owners.userId, shop.createdBy));
  const designerUserId = await createTestUser(tx);
  const [designerAccount] = await tx
    .insert(owners)
    .values({ userId: designerUserId, name: '김민지', phone: '000-0000-0000' })
    .returning({ id: owners.id });
  await tx.insert(shopMembers).values({
    shopId: shop.shopId,
    ownerId: designerAccount.id,
    role: 'staff',
    isManager: false,
    designerId,
    invitedBy: owner.id,
    joinedAt: new Date('2026-10-25T12:00:00+09:00'),
  });
  const adminId = await createTestUser(tx);
  await tx.update(profiles).set({ isAdmin: true }).where(eq(profiles.id, adminId));
  const customer = await createTestCustomer(tx);

  const { reservation, order, slot } = await createTestReservation(
    tx,
    shop,
    customer.customerId,
    '12:00',
    '13:00',
    visitResult === null ? 'confirmed' : 'completed',
    visitResult === null ? {} : { visitResult, visitRecordedAt: VISIT_AT },
    {
      designerName: '민지',
      designerId,
      startAt: START,
      endAt: new Date(START.getTime() + 60 * MINUTE),
      publishAt: new Date('2031-05-07T12:00:00+09:00'),
    },
  );
  const [coupon] = await tx
    .insert(coupons)
    .values({
      customerId: customer.customerId,
      amount: 3_000,
      reason: 'owner_fault_compensation',
      issuedAt: new Date('2031-04-01T10:00:00+09:00'),
      expiresAt: COUPON_EXPIRES_AT,
      usedOrderId: order.id,
      usedAt: new Date('2031-05-08T10:00:00+09:00'),
    })
    .returning({ id: coupons.id });
  await tx
    .update(orders)
    .set({
      extraOptions: [{ id: 'opt-long', name: '기장 추가', amount: 10_000 }],
      optionsAmount: 10_000,
      couponId: coupon.id,
      couponAmount: 3_000,
      amount: 21_000,
    })
    .where(eq(orders.id, order.id));
  paidOnPortOne(order.paymentId, 21_000, new Date('2031-05-08T10:00:00+09:00'));
  if (optionRefunded) {
    const paid = flow.payments.get(order.paymentId)!;
    flow.payments.set(order.paymentId, {
      ...paid,
      status: 'PARTIAL_CANCELLED',
      cancellations: [{ id: 'option-refund', amount: 10_000, reason: '하지 않은 옵션' }],
    });
    await tx.insert(refunds).values({
      orderId: order.id,
      reservationId: reservation.id,
      reason: 'option_skipped',
      status: 'done',
      penaltyRate: 0,
      refundAmount: 10_000,
      penaltyAmount: 0,
      pgCancellationId: 'option-refund',
      processedAt: VISIT_AT,
      createdAt: VISIT_AT,
    });
    await tx
      .update(reservations)
      .set({ skippedOptionIds: ['opt-long'], skippedOptionsAmount: 10_000 })
      .where(eq(reservations.id, reservation.id));
  }
  const [dispute] = await tx
    .insert(disputes)
    .values({
      reservationId: reservation.id,
      type: visitResult === 'no_show' ? 'no_show' : 'after_start',
      content: '예약 시각에 갔는데 샵이 닫혀 있었어요',
      status: 'open',
      channel: 'app',
      receivedAt: DISPUTE_AT,
      createdAt: DISPUTE_AT,
    })
    .returning({ id: disputes.id });
  signIn(adminId, 'admin');
  return {
    shopId: shop.shopId,
    ownerUserId: shop.createdBy,
    designerUserId,
    customer,
    adminId,
    couponId: coupon.id,
    disputeId: dispute.id,
    reservationId: reservation.id,
    orderId: order.id,
    slotId: slot.id,
    paymentId: order.paymentId,
  };
}
type Base = Awaited<ReturnType<typeof setup>>;

const codeOf = (result: { ok: boolean; error?: { code: string } }) =>
  result.ok ? 'ok' : result.error!.code;
const change = ({ disputeId }: Base) => changeToOwnerFault({ disputeId, memo: `  ${MEMO}  ` });

/** 바꾼 뒤 남은 기록: 예약과 매물, 원장님 사정 취소 환불, 이의제기, 쓴 쿠폰, 보상 쿠폰, 패널티 */
async function recordsOf(tx: TestTx, base: Base) {
  const [reservation] = await tx
    .select({
      status: reservations.status,
      cancelActor: reservations.cancelActor,
      visitResult: reservations.visitResult,
      hoursBeforeStart: reservations.hoursBeforeStartAtCancel,
      slotStatus: slots.status,
    })
    .from(reservations)
    .innerJoin(slots, eq(slots.id, reservations.slotId))
    .where(eq(reservations.id, base.reservationId));
  const paidBack = await tx
    .select({
      reason: refunds.reason,
      status: refunds.status,
      refundAmount: refunds.refundAmount,
      penaltyAmount: refunds.penaltyAmount,
      reviewReason: refunds.reviewReason,
      processedBy: refunds.processedBy,
    })
    .from(refunds)
    .where(eq(refunds.reservationId, base.reservationId));
  const [dispute] = await tx
    .select({
      status: disputes.status,
      outcome: disputes.outcome,
      result: disputes.result,
      handledBy: disputes.handledBy,
      handledAt: disputes.handledAt,
    })
    .from(disputes)
    .where(eq(disputes.id, base.disputeId));
  const [usedCoupon] = await tx
    .select({ usedOrderId: coupons.usedOrderId, expiresAt: coupons.expiresAt })
    .from(coupons)
    .where(eq(coupons.id, base.couponId));
  const compensation = await tx
    .select({ amount: coupons.amount })
    .from(coupons)
    .where(eq(coupons.sourceReservationId, base.reservationId));
  const penalties = await tx
    .select({ amount: ownerPenalties.amount })
    .from(ownerPenalties)
    .where(eq(ownerPenalties.reservationId, base.reservationId));
  return {
    reservation,
    refund: paidBack.find((row) => row.reason === 'owner_fault') ?? null,
    dispute,
    usedCoupon,
    compensation: compensation.map((row) => row.amount),
    penalties: penalties.map((row) => row.amount),
  };
}

/** 끝난 뒤의 기록. at은 끝난 시각 */
const changedRecords = (
  base: Base,
  refundAmount: number,
  visitResult: VisitResult | null,
  at = NOW,
) => ({
  reservation: {
    status: 'cancelled',
    cancelActor: 'owner_fault',
    visitResult,
    // 시작하고 70시간 뒤에 바꿨다
    hoursBeforeStart: -70,
    slotStatus: 'cancelled',
  },
  refund: {
    reason: 'owner_fault',
    status: 'done',
    refundAmount,
    penaltyAmount: 0,
    reviewReason: null,
    processedBy: base.adminId,
  },
  dispute: {
    status: 'resolved',
    outcome: 'owner_fault_cancel',
    result: MEMO,
    handledBy: base.adminId,
    handledAt: at,
  },
  usedCoupon: { usedOrderId: null, expiresAt: COUPON_EXPIRES_AT },
  compensation: [3_000],
  penalties: [5_000],
});
/** 아직 아무것도 바뀌지 않은 이의제기와 쿠폰·패널티 */
const untouched = (base: Base) => ({
  dispute: { status: 'open', outcome: null, result: null, handledBy: null, handledAt: null },
  usedCoupon: { usedOrderId: base.orderId, expiresAt: COUPON_EXPIRES_AT },
  compensation: [],
  penalties: [],
});

/** 그 사람이 받은 알림의 제목과 내용 */
async function inboxOf(tx: TestTx, userId: string) {
  const rows = await tx
    .select({ payload: notifications.payload })
    .from(notifications)
    .where(eq(notifications.userId, userId));
  return rows.map(({ payload }) => {
    const { title, body } = payload as { title: string; body: string };
    return `${title} / ${body}`;
  });
}
const alertsOf = async (tx: TestTx, base: Base) => ({
  customer: await inboxOf(tx, base.customer.userId),
  owner: await inboxOf(tx, base.ownerUserId),
  designer: await inboxOf(tx, base.designerUserId),
});
const ALERTS = {
  customer: [
    '원장님 사정으로 예약이 취소됐어요 / 결제한 금액을 모두 돌려드리고 3,000원 쿠폰을 드렸어요. 사용하신 쿠폰도 돌려드렸어요',
  ],
  owner: [`${SHOP_TITLE}. 패널티 5,000원은 정산에서 빼요`],
  designer: [SHOP_TITLE],
};

/** 이 이의제기에 남은 운영자 처리 기록 */
const actionsOf = (tx: TestTx, base: Base) =>
  tx
    .select({ action: adminActions.action, adminId: adminActions.adminId, memo: adminActions.memo })
    .from(adminActions)
    .where(eq(adminActions.targetId, base.disputeId));

/** 이 거래의 정산 줄. settlementId가 null이면 아직 묶이지 않았다 */
const insertItem = (tx: TestTx, base: Base, settlementId: string | null) =>
  tx.insert(settlementItems).values({
    shopId: base.shopId,
    orderId: base.orderId,
    kind: 'sale',
    baseAmount: 24_000,
    feeRate: 0,
    feeAmount: 0,
    feeVat: 0,
    paymentFeeRate: 3,
    paymentFee: 720,
    paymentFeeVat: 72,
    payoutAmount: 23_208,
    pgFeeActual: null,
    settlementId,
  });
const itemsOf = (tx: TestTx, base: Base) =>
  tx
    .select({ id: settlementItems.id })
    .from(settlementItems)
    .where(eq(settlementItems.orderId, base.orderId));

/** 정산 묶기를 돌린 뒤 이 거래의 정산 줄 수 */
async function bundled(tx: TestTx, base: Base) {
  await runSettlementBatch(getDb(), { now: PAYOUT_RUN, paymentFeeRate: 3 });
  return (await itemsOf(tx, base)).length;
}

/** 정리 작업(sweep-cancels.ts)이 하는 일을 이 예약에만 한다 */
async function sweep(base: Base, now: Date) {
  const [mine] = await readStaleCancels(getDb(), {
    requestedBefore: later(20),
    limit: 1,
    reservationId: base.reservationId,
  });
  return settleRequestedCancel(getDb(), mine, now);
}

describeDb('FLOW-09 이의제기 → 원장님 사정 취소로 바꿈 (서버 흐름, 실제 DB)', () => {
  beforeEach(resetFlow);
  afterAll(closeTestDb);

  it('방문으로 처리하고 옵션도 돌려준 예약: 남은 금액만 환불하고 쿠폰·패널티·이의제기 결론·알림까지 한 번에 한다', async () => {
    await withRollback(async (tx) => {
      const base = await setup(tx, { optionRefunded: true });
      expect(dataOf(await previewOwnerFaultChange(base.disputeId))).toMatchObject({
        changeable: true,
        paidAmount: 21_000,
        refundedAmount: 10_000,
        refundAmount: 11_000,
        usedCouponAmount: 3_000,
        compensationCouponAmount: 3_000,
        penaltyAmount: 5_000,
      });

      expect(dataOf(await change(base))).toEqual({
        disputeId: base.disputeId,
        reservationId: base.reservationId,
        refundAmount: 11_000,
      });
      expect(flow.cancels).toEqual([
        {
          paymentId: base.paymentId,
          reason: '원장님 사정 취소',
          amount: 11_000,
          currentCancellableAmount: 11_000,
        },
      ]);
      expect(await recordsOf(tx, base)).toEqual(changedRecords(base, 11_000, 'visited'));
      expect(await actionsOf(tx, base)).toEqual([
        { action: 'dispute.owner_fault_cancel', adminId: base.adminId, memo: MEMO },
      ]);
      await runAfterTasks();
      expect(await alertsOf(tx, base)).toEqual(ALERTS);

      // 이미 지난 시간이라 [다시 열기]는 없다
      expect(
        await readSameTimeReopen(getDb(), {
          reservationId: base.reservationId,
          shopId: base.shopId,
          now: NOW,
        }),
      ).toEqual({ status: 'started' });

      // 다시 눌러도 두 번 돌려주지 않는다
      expect(codeOf(await change(base))).toBe('ALREADY_RESOLVED');
      expect(flow.cancels).toHaveLength(1);

      // 원장님 정산: 0원이고 시작 몇 시간 전인지는 없다. 목요일 정산에 묶이지 않는다
      expect(await bundled(tx, base)).toBe(0);
      signIn(base.ownerUserId, 'owner');
      const { items } = dataOf(
        await getSettlementItems({ shopId: base.shopId, from: '2031-05-01', to: '2031-05-31' }),
      );
      expect(items.find((item) => item.reservationId === base.reservationId)).toMatchObject({
        kind: 'owner_cancel',
        hoursBeforeStart: null,
        baseAmount: 0,
        payoutAmount: 0,
        ownerPenalty: { amount: 5_000, remaining: 5_000 },
        hold: null,
        status: 'no_payout',
      });
    });
  });

  it.each(['no_show', null] as const)(
    '노쇼로 처리했거나 아직 처리하지 않은 예약(%s)도 결제액을 모두 돌려주고, 그 기록은 그대로 둔다',
    async (visitResult) => {
      await withRollback(async (tx) => {
        const base = await setup(tx, { visitResult });
        expect(dataOf(await change(base)).refundAmount).toBe(21_000);
        expect(await recordsOf(tx, base)).toEqual(changedRecords(base, 21_000, visitResult));
      });
    },
  );

  it('환불이 늦으면 결론을 기다린다. 그동안 다른 결론을 받지 않고, 정리 작업이 끝내면 결론과 알림이 저절로 남는다', async () => {
    await withRollback(async (tx) => {
      const base = await setup(tx, { optionRefunded: true });
      const paid = flow.payments.get(base.paymentId)!;
      // 포트원이 취소를 받았지만 아직 처리 중이다. 앞서 돌려준 옵션 환불만 끝나 있다
      flow.payments.set(base.paymentId, { ...paid, amountTotal: null, cancelInProgress: true });
      expect(codeOf(await change(base))).toBe('CHANGE_FINISHING');
      expect(await recordsOf(tx, base)).toMatchObject({
        reservation: { status: 'completed', visitResult: 'visited' },
        refund: { status: 'requested', refundAmount: 11_000 },
        ...untouched(base),
      });
      expect(dataOf(await previewOwnerFaultChange(base.disputeId))).toMatchObject({
        inProgress: true,
        changeable: true,
        refundAmount: 11_000,
      });

      const resolve = () =>
        resolveDispute({ disputeId: base.disputeId, outcome: 'no_change', memo: '그대로 둠' });
      expect(codeOf(await resolve())).toBe('OWNER_FAULT_IN_PROGRESS');
      // 다시 눌러도 이어서 할 뿐 처리 기록은 한 줄이다
      expect(codeOf(await change(base))).toBe('CHANGE_FINISHING');
      expect(await actionsOf(tx, base)).toHaveLength(1);
      expect(await sweep(base, later(30))).toBe('left');

      flow.payments.set(base.paymentId, {
        ...paid,
        status: 'CANCELLED',
        cancellations: [
          ...paid.cancellations,
          { id: 'late-cancel', amount: 11_000, reason: '원장님 사정 취소' },
        ],
      });
      flow.account = null;
      expect(await sweep(base, later(30))).toBe('finished');
      await runAfterTasks();
      expect(await recordsOf(tx, base)).toEqual(changedRecords(base, 11_000, 'visited', later(30)));
      expect(await alertsOf(tx, base)).toEqual(ALERTS);
    });
  });

  it('포트원이 환불하지 않았으면 예약과 이의제기는 그대로고, 다른 결론을 고르거나 다시 바꿀 수 있다', async () => {
    await withRollback(async (tx) => {
      const base = await setup(tx, { optionRefunded: true });
      const paid = flow.payments.get(base.paymentId)!;
      flow.payments.set(base.paymentId, { ...paid, amountTotal: null });
      expect(codeOf(await change(base))).toBe('REFUND_FAILED');
      await runAfterTasks();
      expect(await recordsOf(tx, base)).toMatchObject({
        reservation: { status: 'completed', cancelActor: null, slotStatus: 'completed' },
        refund: null,
        ...untouched(base),
      });
      expect(await alertsOf(tx, base)).toEqual({ customer: [], owner: [], designer: [] });

      // 포트원이 다시 되면 처음부터 다시 해서 끝난다
      flow.payments.set(base.paymentId, paid);
      flow.now = later(5);
      expect(dataOf(await change(base)).refundAmount).toBe(11_000);
      expect((await recordsOf(tx, base)).dispute).toMatchObject({ outcome: 'owner_fault_cancel' });
    });
  });

  it('환불이 실패해 다시 시작하면서 메모를 고쳐 적으면 결론에는 마지막 메모가 남는다', async () => {
    await withRollback(async (tx) => {
      const base = await setup(tx);
      // 5분 전에 시작했다가 환불이 실패한 기록. 이 테스트는 트랜잭션 하나라 함수를 두 번 부르면 두 기록의 시각이 같고,
      // 운영자 작업 기록은 고칠 수 없어서(#372) 앞선 시각으로 직접 넣는다
      await tx.insert(adminActions).values({
        adminId: base.adminId,
        action: 'dispute.owner_fault_cancel',
        targetType: 'dispute',
        targetId: base.disputeId,
        memo: '처음에 적은 메모',
        createdAt: sql`now() - interval '5 minutes'`,
      });
      dataOf(await changeToOwnerFault({ disputeId: base.disputeId, memo: '원장님과 다시 통화함' }));
      expect(await actionsOf(tx, base)).toHaveLength(2);
      expect((await recordsOf(tx, base)).dispute).toMatchObject({
        outcome: 'owner_fault_cancel',
        result: '원장님과 다시 통화함',
      });
    });
  });

  it('알림을 보내기 전에 서버가 멈춰도 다음 작업이 손님과 샵에 보내고, 두 번 보내지 않는다', async () => {
    await withRollback(async (tx) => {
      const base = await setup(tx);
      dataOf(await change(base));
      flow.afterTasks = [];
      expect(await sendMissedBookingAlerts(getDb(), later(5))).toEqual({ due: 1, failed: 0 });
      expect(await alertsOf(tx, base)).toEqual(ALERTS);
      expect(await sendMissedBookingAlerts(getDb(), later(10))).toEqual({ due: 0, failed: 0 });
    });
  });

  it('손님이 먼저 취소했거나 이미 취소·무효됐거나 정산에 묶였거나 다른 환불이 진행 중이면 바꾸지 않는다', async () => {
    await withRollback(async (tx) => {
      const tryBlocked = async (
        code: string,
        prepare: (base: Base) => Promise<unknown>,
      ): Promise<void> => {
        const base = await setup(tx);
        await prepare(base);
        expect(dataOf(await previewOwnerFaultChange(base.disputeId))).toMatchObject({
          changeable: false,
          blockReason: code,
        });
        expect(codeOf(await change(base))).toBe(code);
        expect(await actionsOf(tx, base)).toEqual([]);
        expect((await recordsOf(tx, base)).refund).toBeNull();
      };
      const cancelledBy = (cancelActor: 'customer' | 'agreed') => (base: Base) =>
        tx
          .update(reservations)
          .set({ status: 'cancelled', cancelActor, cancelledAt: START, visitResult: null })
          .where(eq(reservations.id, base.reservationId));

      await tryBlocked('CUSTOMER_CANCELLED', cancelledBy('customer'));
      await tryBlocked('ALREADY_CANCELLED', cancelledBy('agreed'));
      await tryBlocked('ALREADY_VOIDED', (base) =>
        tx
          .update(reservations)
          .set({ voidedAt: NOW })
          .where(eq(reservations.id, base.reservationId)),
      );
      await tryBlocked('REFUND_IN_PROGRESS', (base) =>
        tx.insert(refunds).values({
          orderId: base.orderId,
          reservationId: base.reservationId,
          reason: 'void',
          status: 'requested',
          penaltyRate: 0,
          refundAmount: 21_000,
          penaltyAmount: 0,
          createdAt: NOW,
        }),
      );
      await tryBlocked('SETTLEMENT_BUNDLED', async (base) => {
        const [settlement] = await tx
          .insert(settlements)
          .values({
            shopId: base.shopId,
            periodStart: '2031-05-09',
            periodEnd: '2031-05-15',
            itemCount: 1,
            totalBaseAmount: 24_000,
            totalFeeAmount: 0,
            penaltyDeducted: 0,
            payoutAmount: 23_208,
            status: 'pending',
          })
          .returning({ id: settlements.id });
        await insertItem(tx, base, settlement.id);
      });
      expect(flow.cancels).toEqual([]);
    });
  });

  it('원장님·손님 계정으로 부르면 막히고 아무것도 바뀌지 않는다', async () => {
    await withRollback(async (tx) => {
      const base = await setup(tx);
      for (const [userId, mode] of [
        [base.ownerUserId, 'owner'],
        [base.customer.userId, 'customer'],
      ] as const) {
        signIn(userId, mode);
        expect(codeOf(await previewOwnerFaultChange(base.disputeId))).not.toBe('ok');
        expect(codeOf(await change(base))).not.toBe('ok');
      }
      expect(flow.cancels).toEqual([]);
      expect(await recordsOf(tx, base)).toMatchObject({ refund: null, ...untouched(base) });
    });
  });

  it('아직 묶이지 않은 정산 줄이 있으면 바꾸면서 지운다(정산 0원)', async () => {
    await withRollback(async (tx) => {
      const base = await setup(tx);
      await insertItem(tx, base, null);
      expect(await itemsOf(tx, base)).toHaveLength(1);
      dataOf(await change(base));
      expect(await itemsOf(tx, base)).toEqual([]);
    });
  });

  it('바꾸는 환불이 진행 중이면 이의제기가 없어도 정산에 묶지 않는다', async () => {
    await withRollback(async (tx) => {
      const base = await setup(tx);
      await tx.delete(disputes).where(eq(disputes.id, base.disputeId));
      await tx.insert(refunds).values({
        orderId: base.orderId,
        reservationId: base.reservationId,
        reason: 'owner_fault',
        status: 'requested',
        penaltyRate: 0,
        refundAmount: 21_000,
        penaltyAmount: 0,
        createdAt: NOW,
      });
      expect(await bundled(tx, base)).toBe(0);
      // 진행 중 기록이 없으면 묶이는 거래다
      await tx.delete(refunds).where(eq(refunds.reservationId, base.reservationId));
      expect(await bundled(tx, base)).toBe(1);
    });
  });
});
