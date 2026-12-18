// 방문·노쇼 처리 저장(recordVisitInTx)을 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// 동시에 두 번 처리하는 경우는 visit-concurrency.db.test.ts가 본다.
// 방문 처리 때 뺀 옵션(S-111 ②)은 예약 줄 기록과 진행 중 옵션 환불 기록을 같이 남기는지, 틀리면 아무것도 바꾸지 않는지 본다.
// 답을 기다리는 옵션 환불 신청(S-111 ③)은 원장님·운영자 방문 완료 창에서 같이 답하고, 노쇼면 운영자 확인으로 넘기는지 본다.

import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  optionRefundRequests,
  orders,
  refunds,
  type VisitResult,
  reservations,
  slots,
} from '@/db/schema';
import {
  escalateOptionRefundRequest,
  insertOptionRefundRequest,
  readOptionRefundRequests,
} from '@/server/refunds/option-refund-request-store';

import {
  createTestCustomer,
  createTestDesigner,
  createTestReservation,
  createTestShop,
  createTestUser,
} from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../tests/db/test-db';
import { recordVisitInTx } from './visit-store';

// 매물은 한국 시간 11/1 10:00~11:00(fixtures의 testSlot 날짜)
const START = new Date('2026-11-01T10:00:00+09:00');
const NOW = new Date('2026-11-01T12:00:00+09:00');

async function reservationOf(tx: TestTx, reservationId: string) {
  const [row] = await tx.select().from(reservations).where(eq(reservations.id, reservationId));
  const [slot] = await tx.select().from(slots).where(eq(slots.id, row.slotId));
  return { reservation: row, slot };
}

/** 승인 샵의 예약됨 예약 한 건(10:00~11:00) */
async function confirmedReservation(tx: TestTx) {
  const shop = await createTestShop(tx, { status: 'approved' });
  const { customerId } = await createTestCustomer(tx);
  const made = await createTestReservation(tx, shop, customerId, '10:00', '11:00', 'confirmed');
  return { shop, customerId, reservationId: made.reservation.id };
}

const record = (
  tx: TestTx,
  shop: { shopId: string; createdBy: string },
  reservationId: string,
  result: VisitResult,
  now = NOW,
  skippedOptionIds?: string[],
) =>
  recordVisitInTx(tx, {
    shopId: shop.shopId,
    reservationId,
    result,
    recordedBy: shop.createdBy,
    now,
    skippedOptionIds,
  });

// 손님이 고른 옵션: 기장(묶음) 5,000원 + 클리닉 10,000원
const LONG = { id: 'opt-long', name: '기장 추가(어깨 아래)', amount: 5_000, group: '기장' };
const CLINIC = { id: 'opt-clinic', name: '클리닉', amount: 10_000 };

/** 옵션 두 개를 고른 예약됨 예약. 결제액은 따로 주지 않으면 쿠폰 없이 판매가 + 15,000원 */
async function reservationWithOptions(tx: TestTx, paidAmount?: number) {
  const shop = await createTestShop(tx, { status: 'approved' });
  const { customerId } = await createTestCustomer(tx);
  const made = await createTestReservation(tx, shop, customerId, '10:00', '11:00', 'confirmed');
  await tx
    .update(orders)
    .set({
      extraOptions: [LONG, CLINIC],
      optionsAmount: 15_000,
      amount: paidAmount ?? made.order.salePrice + 15_000,
    })
    .where(eq(orders.id, made.order.id));
  return { shop, made };
}

const refundsOf = (tx: TestTx, reservationId: string) =>
  tx.select().from(refunds).where(eq(refunds.reservationId, reservationId));

describeDb('방문·노쇼 처리 저장 (실제 DB)', () => {
  afterAll(closeTestDb);

  it.each(['visited', 'no_show'] as const)(
    '%s: 예약은 이용 완료 + 결과·처리 시각·처리한 원장님, 매물은 완료로 한 번에 바꾼다',
    async (result) => {
      await withRollback(async (tx) => {
        const { shop, reservationId } = await confirmedReservation(tx);

        expect(await record(tx, shop, reservationId, result)).toEqual({
          ok: true,
          data: {
            reservationId,
            visitResult: result,
            recordedAt: NOW.toISOString(),
            skippedOptionNames: [],
          },
        });
        const { reservation, slot } = await reservationOf(tx, reservationId);
        expect(reservation).toMatchObject({
          status: 'completed',
          visitResult: result,
          visitRecordedAt: NOW,
          visitRecordedBy: shop.createdBy,
        });
        expect(slot.status).toBe('completed');
      });
    },
  );

  it('딱 시작 시각이면 처리하고, 1ms 전이면 TOO_EARLY로 아무것도 바꾸지 않는다', async () => {
    await withRollback(async (tx) => {
      const { shop, reservationId } = await confirmedReservation(tx);

      const early = await record(tx, shop, reservationId, 'visited', new Date(START.getTime() - 1));
      expect(early.ok ? null : early.error.code).toBe('TOO_EARLY');
      let { reservation, slot } = await reservationOf(tx, reservationId);
      expect(reservation).toMatchObject({ status: 'confirmed', visitResult: null });
      expect(slot.status).toBe('reserved');

      expect((await record(tx, shop, reservationId, 'visited', START)).ok).toBe(true);
      ({ reservation, slot } = await reservationOf(tx, reservationId));
      expect(reservation.status).toBe('completed');
      expect(slot.status).toBe('completed');
    });
  });

  it('두 번째 처리는 ALREADY_RECORDED이고 처음 결과가 그대로 남는다', async () => {
    await withRollback(async (tx) => {
      const { shop, reservationId } = await confirmedReservation(tx);
      expect((await record(tx, shop, reservationId, 'visited')).ok).toBe(true);

      const later = new Date(NOW.getTime() + 60_000);
      const second = await record(tx, shop, reservationId, 'no_show', later);
      expect(second.ok ? null : second.error.code).toBe('ALREADY_RECORDED');
      const { reservation } = await reservationOf(tx, reservationId);
      expect(reservation).toMatchObject({ visitResult: 'visited', visitRecordedAt: NOW });
    });
  });

  it('다른 샵의 예약이나 없는 예약은 RESERVATION_NOT_FOUND이고 바꾸지 않는다', async () => {
    await withRollback(async (tx) => {
      const { reservationId } = await confirmedReservation(tx);
      const otherShop = await createTestShop(tx, { status: 'approved' });

      const other = await record(tx, otherShop, reservationId, 'no_show');
      expect(other.ok ? null : other.error.code).toBe('RESERVATION_NOT_FOUND');
      const missing = await record(tx, otherShop, crypto.randomUUID(), 'no_show');
      expect(missing.ok ? null : missing.error.code).toBe('RESERVATION_NOT_FOUND');
      const { reservation, slot } = await reservationOf(tx, reservationId);
      expect(reservation).toMatchObject({ status: 'confirmed', visitResult: null });
      expect(slot.status).toBe('reserved');
    });
  });

  describe.each(['none', 'visit-no-designer'])('깨뜨리기 확인 %s', (mutant) => {
    beforeEach(() => {
      (globalThis as { __mutant?: string }).__mutant = mutant;
    });
    afterEach(() => {
      (globalThis as { __mutant?: string }).__mutant = undefined;
    });

    it('디자이너 계정은 자기 디자이너의 예약만 처리한다. 다른 디자이너·정하지 않음 예약은 RESERVATION_NOT_FOUND이고, 매니저는 모두 처리한다(MEMBER-07)', async () => {
      await withRollback(async (tx) => {
        const { shop, customerId, reservationId } = await confirmedReservation(tx);
        const minji = await createTestDesigner(tx, shop.shopId, '민지');
        const seoyeon = await createTestDesigner(tx, shop.shopId, '서연', { sortOrder: 1 });
        const visit = (id: string, member: { role: 'manager' | 'designer'; designerId: string }) =>
          recordVisitInTx(tx, {
            shopId: shop.shopId,
            member,
            reservationId: id,
            result: 'visited',
            recordedBy: shop.createdBy,
            now: NOW,
          });
        const codeOf = (result: Awaited<ReturnType<typeof visit>>) =>
          result.ok ? 'ok' : result.error.code;
        const me = { role: 'designer', designerId: minji } as const;

        // 정하지 않음 → 다른 디자이너 → 내 디자이너
        expect(codeOf(await visit(reservationId, me))).toBe('RESERVATION_NOT_FOUND');
        const { slot } = await reservationOf(tx, reservationId);
        // 디자이너 번호와 이름은 같이 넣는다(0040)
        const assign = (designerName: string, designerId: string) =>
          tx.update(slots).set({ designerName, designerId }).where(eq(slots.id, slot.id));
        await assign('서연', seoyeon);
        expect(codeOf(await visit(reservationId, me))).toBe('RESERVATION_NOT_FOUND');
        expect((await reservationOf(tx, reservationId)).reservation.status).toBe('confirmed');
        await assign('민지', minji);
        expect(codeOf(await visit(reservationId, me))).toBe('ok');

        const other = await createTestReservation(
          tx,
          shop,
          customerId,
          '11:00',
          '12:00',
          'confirmed',
        );
        expect(codeOf(await visit(other.reservation.id, { ...me, role: 'manager' }))).toBe('ok');
      });
    });
  });

  it('취소된 예약은 NOT_RESERVED이고 바꾸지 않는다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const { customerId } = await createTestCustomer(tx);
      const made = await createTestReservation(tx, shop, customerId, '10:00', '11:00', 'cancelled');

      const result = await record(tx, shop, made.reservation.id, 'no_show');
      expect(result.ok ? null : result.error.code).toBe('NOT_RESERVED');
      const { reservation, slot } = await reservationOf(tx, made.reservation.id);
      expect(reservation).toMatchObject({ status: 'cancelled', visitResult: null });
      expect(slot.status).toBe('cancelled');
    });
  });

  it('취소 환불이 진행 중이면(합의 후 취소 동의 등) CANCEL_IN_PROGRESS이고 바꾸지 않는다(#320)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const { customerId } = await createTestCustomer(tx);
      const made = await createTestReservation(tx, shop, customerId, '10:00', '11:00', 'confirmed');
      await tx.insert(refunds).values({
        orderId: made.order.id,
        reservationId: made.reservation.id,
        reason: 'agreed_cancel',
        status: 'requested',
        penaltyRate: 50,
        refundAmount: 7000,
        penaltyAmount: 7000,
      });

      const result = await record(tx, shop, made.reservation.id, 'visited');
      expect(result.ok ? null : result.error.code).toBe('CANCEL_IN_PROGRESS');
      const { reservation } = await reservationOf(tx, made.reservation.id);
      expect(reservation).toMatchObject({ status: 'confirmed', visitResult: null });
    });
  });

  it('원장님 귀책 취소 환불이 진행 중이어도 CANCEL_IN_PROGRESS이고 바꾸지 않는다(#419)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const { customerId } = await createTestCustomer(tx);
      const made = await createTestReservation(tx, shop, customerId, '10:00', '11:00', 'confirmed');
      await tx.insert(refunds).values({
        orderId: made.order.id,
        reservationId: made.reservation.id,
        reason: 'owner_fault',
        status: 'requested',
        penaltyRate: 0,
        refundAmount: 14_000,
        penaltyAmount: 0,
      });

      const result = await record(tx, shop, made.reservation.id, 'no_show');
      expect(result.ok ? null : result.error.code).toBe('CANCEL_IN_PROGRESS');
      const { reservation } = await reservationOf(tx, made.reservation.id);
      expect(reservation).toMatchObject({ status: 'confirmed', visitResult: null });
    });
  });

  it('방문에서 뺀 옵션(S-111 ②): 예약에 id(주문 순서)·금액을 남기고 그 금액의 진행 중 옵션 환불 기록을 같이 넣는다', async () => {
    await withRollback(async (tx) => {
      const { shop, made } = await reservationWithOptions(tx);

      const result = await record(tx, shop, made.reservation.id, 'visited', NOW, [
        'opt-clinic',
        'opt-long',
      ]);
      // 알림에 쓰는 뺀 옵션 이름도 주문에 적힌 순서로 돌려준다
      expect(result).toMatchObject({
        ok: true,
        data: { skippedOptionNames: ['기장 추가(어깨 아래)', '클리닉'] },
      });
      const { reservation } = await reservationOf(tx, made.reservation.id);
      expect(reservation).toMatchObject({
        status: 'completed',
        visitResult: 'visited',
        skippedOptionIds: ['opt-long', 'opt-clinic'],
        skippedOptionsAmount: 15_000,
      });
      expect(await refundsOf(tx, made.reservation.id)).toEqual([
        expect.objectContaining({
          orderId: made.order.id,
          reason: 'option_skipped',
          status: 'requested',
          band: null,
          penaltyRate: 0,
          refundAmount: 15_000,
          penaltyAmount: 0,
          processedAt: null,
          createdAt: NOW,
        }),
      ]);
    });
  });

  it('🟡 돌려줄 금액은 낸 돈까지만: 쿠폰으로 결제액이 뺀 옵션 금액보다 작으면 결제액만 돌려준다', async () => {
    await withRollback(async (tx) => {
      // 결제액(12,000원)이 뺀 옵션 금액(15,000원)보다 작은 주문. 쿠폰을 크게 쓴 경우다
      const { shop, made } = await reservationWithOptions(tx, 12_000);

      expect(
        (await record(tx, shop, made.reservation.id, 'visited', NOW, ['opt-long', 'opt-clinic']))
          .ok,
      ).toBe(true);
      const { reservation } = await reservationOf(tx, made.reservation.id);
      // 정산 기준 금액에서는 뺀 옵션 금액 전부가 빠진다
      expect(reservation.skippedOptionsAmount).toBe(15_000);
      const [refund] = await refundsOf(tx, made.reservation.id);
      expect(refund.refundAmount).toBe(12_000);
    });
  });

  it('빼지 않으면 예약의 뺀 옵션 칸은 비어 있고 환불 기록을 넣지 않는다', async () => {
    await withRollback(async (tx) => {
      const { shop, made } = await reservationWithOptions(tx);

      expect((await record(tx, shop, made.reservation.id, 'visited', NOW, [])).ok).toBe(true);
      const { reservation } = await reservationOf(tx, made.reservation.id);
      expect(reservation).toMatchObject({ skippedOptionIds: [], skippedOptionsAmount: 0 });
      expect(await refundsOf(tx, made.reservation.id)).toEqual([]);
    });
  });

  it.each([
    ['노쇼에 옵션을 넣음', 'no_show', ['opt-long']],
    ['고르지 않은 옵션', 'visited', ['opt-parts']],
    ['같은 옵션 두 번', 'visited', ['opt-long', 'opt-long']],
  ] as const)(
    '%s이면 INVALID_INPUT이고 예약·매물·환불을 바꾸지 않는다',
    async (_name, result, ids) => {
      await withRollback(async (tx) => {
        const { shop, made } = await reservationWithOptions(tx);

        const recorded = await record(tx, shop, made.reservation.id, result, NOW, [...ids]);
        expect(recorded.ok ? null : recorded.error.code).toBe('INVALID_INPUT');
        const { reservation, slot } = await reservationOf(tx, made.reservation.id);
        expect(reservation).toMatchObject({
          status: 'confirmed',
          visitResult: null,
          skippedOptionIds: [],
          skippedOptionsAmount: 0,
        });
        expect(slot.status).toBe('reserved');
        expect(await refundsOf(tx, made.reservation.id)).toEqual([]);
      });
    },
  );

  // 손님이 서비스 시작 30분 뒤(방문 처리 전) 기장 추가·클리닉의 환불을 신청했다. 답 기한은 24시간 뒤
  const REQUESTED = new Date('2026-11-01T10:30:00+09:00');
  const DUE = new Date('2026-11-02T10:30:00+09:00');

  async function requestedReservation(tx: TestTx) {
    const { shop, made } = await reservationWithOptions(tx);
    const reservationId = made.reservation.id;
    const requestId = await insertOptionRefundRequest(tx, {
      reservationId,
      optionIds: ['opt-clinic', 'opt-long'],
      requestedAt: REQUESTED,
      answerDueAt: DUE,
    });
    return { shop, reservationId, requestId };
  }

  /** 원장님 방문 완료 창에서 처리(신청에 같이 답한다) */
  const recordByOwner = (
    tx: TestTx,
    shop: { shopId: string; createdBy: string },
    reservationId: string,
    input: {
      result: VisitResult;
      skippedOptionIds?: string[];
      rejectReason?: string;
      now?: Date;
    },
  ) =>
    recordVisitInTx(tx, {
      shopId: shop.shopId,
      reservationId,
      result: input.result,
      recordedBy: shop.createdBy,
      now: input.now ?? NOW,
      skippedOptionIds: input.skippedOptionIds,
      optionRefund: {
        answeredBy: shop.createdBy,
        rejectReason: input.rejectReason ?? null,
        byAdmin: false,
      },
    });

  /** 운영자가 방문 완료 창에서 대신 처리(신청에 같이 답한다) */
  const recordByAdmin = (
    tx: TestTx,
    made: { shop: { shopId: string }; reservationId: string; adminId: string },
    input: {
      result: VisitResult;
      skippedOptionIds?: string[];
      rejectReason?: string;
      now?: Date;
    },
  ) =>
    recordVisitInTx(tx, {
      shopId: made.shop.shopId,
      reservationId: made.reservationId,
      result: input.result,
      recordedBy: made.adminId,
      now: input.now ?? NOW,
      skippedOptionIds: input.skippedOptionIds,
      optionRefund: {
        answeredBy: made.adminId,
        rejectReason: input.rejectReason ?? null,
        byAdmin: true,
      },
    });

  it('방문 완료 창(S-111 ③): 신청한 옵션 중 뺀 것은 돌려줌, 다시 체크한 것은 사유와 함께 거절로 남기고 환불은 방문 처리 환불 하나다', async () => {
    await withRollback(async (tx) => {
      const { shop, reservationId, requestId } = await requestedReservation(tx);

      const recorded = await recordByOwner(tx, shop, reservationId, {
        result: 'visited',
        skippedOptionIds: ['opt-clinic'],
        rejectReason: '기장은 해 드렸어요',
      });
      expect(recorded.ok && recorded.data.optionRefund).toEqual({
        requestId,
        escalated: false,
        refundedOptionNames: ['클리닉'],
        rejectedOptionNames: ['기장 추가(어깨 아래)'],
        // 11/1(일) 처리 → 월 0시부터 영업일 48시간 = 11/4(수) 0시
        disputeDeadlineAt: new Date('2026-11-04T00:00:00+09:00').toISOString(),
      });

      const [request] = await readOptionRefundRequests(tx, reservationId);
      expect(request).toMatchObject({
        id: requestId,
        status: 'answered',
        answeredAt: NOW,
        rejectReason: '기장은 해 드렸어요',
      });
      expect(new Map(request.items.map((item) => [item.optionId, item.result]))).toEqual(
        new Map([
          ['opt-clinic', 'refunded'],
          ['opt-long', 'rejected'],
        ]),
      );
      const { reservation } = await reservationOf(tx, reservationId);
      expect(reservation).toMatchObject({
        status: 'completed',
        skippedOptionIds: ['opt-clinic'],
        skippedOptionsAmount: 10_000,
      });
      expect(await refundsOf(tx, reservationId)).toEqual([
        expect.objectContaining({
          reason: 'option_skipped',
          status: 'requested',
          refundAmount: 10_000,
          optionRequestId: null,
        }),
      ]);
    });
  });

  it('방문 완료 창(S-111 ③): 거절하는데 사유가 없으면 REASON_REQUIRED이고 예약·신청·환불을 바꾸지 않는다', async () => {
    await withRollback(async (tx) => {
      const { shop, reservationId } = await requestedReservation(tx);

      const recorded = await recordByOwner(tx, shop, reservationId, {
        result: 'visited',
        skippedOptionIds: ['opt-clinic'],
      });
      expect(recorded.ok ? null : recorded.error.code).toBe('REASON_REQUIRED');
      const { reservation } = await reservationOf(tx, reservationId);
      expect(reservation).toMatchObject({ status: 'confirmed', skippedOptionIds: [] });
      const [request] = await readOptionRefundRequests(tx, reservationId);
      expect(request.status).toBe('pending');
      expect(await refundsOf(tx, reservationId)).toEqual([]);
    });
  });

  it('노쇼로 처리하면(S-111 ③) 답을 기다리던 신청을 바로 운영자 확인으로 넘기고 옵션 결과는 남기지 않는다', async () => {
    await withRollback(async (tx) => {
      const { shop, reservationId, requestId } = await requestedReservation(tx);

      const recorded = await recordByOwner(tx, shop, reservationId, { result: 'no_show' });
      expect(recorded.ok && recorded.data.optionRefund).toEqual({
        requestId,
        escalated: true,
        refundedOptionNames: [],
        rejectedOptionNames: [],
        disputeDeadlineAt: null,
      });
      const [row] = await tx
        .select()
        .from(optionRefundRequests)
        .where(eq(optionRefundRequests.id, requestId));
      expect(row).toMatchObject({ status: 'admin_review', escalatedAt: NOW, answeredAt: null });
      const [request] = await readOptionRefundRequests(tx, reservationId);
      expect(request.items.map((item) => item.result)).toEqual([null, null]);
    });
  });

  it('운영자 대신 처리(S-111 ③ 4번): 원장님 답을 기다리는 신청과 운영자 확인으로 넘어온 신청 모두에 같이 답하고 운영자가 답한 것으로 남긴다', async () => {
    await withRollback(async (tx) => {
      const adminId = await createTestUser(tx);
      const waiting = { ...(await requestedReservation(tx)), adminId };
      const recorded = await recordByAdmin(tx, waiting, {
        result: 'visited',
        skippedOptionIds: ['opt-clinic'],
        rejectReason: '사진으로 확인했어요',
      });
      expect(recorded.ok && recorded.data.optionRefund).toMatchObject({
        requestId: waiting.requestId,
        escalated: false,
        refundedOptionNames: ['클리닉'],
        rejectedOptionNames: ['기장 추가(어깨 아래)'],
      });
      const [answered] = await readOptionRefundRequests(tx, waiting.reservationId);
      expect(answered).toMatchObject({
        status: 'answered',
        answeredAt: NOW,
        answeredByAdmin: true,
        rejectReason: '사진으로 확인했어요',
      });
      expect(await refundsOf(tx, waiting.reservationId)).toEqual([
        expect.objectContaining({ reason: 'option_skipped', refundAmount: 10_000 }),
      ]);

      // 넘어온 신청: 거절하는데 사유가 없으면 막고, 사유가 있으면 답한다. 넘어온 시각은 그대로다
      const review = { ...(await requestedReservation(tx)), adminId };
      const later = new Date(DUE.getTime() + 60 * 60 * 1000);
      await escalateOptionRefundRequest(tx, { requestId: review.requestId, now: DUE });
      const blocked = await recordByAdmin(tx, review, {
        result: 'visited',
        skippedOptionIds: ['opt-clinic'],
        now: later,
      });
      expect(blocked.ok ? null : blocked.error.code).toBe('REASON_REQUIRED');
      expect((await reservationOf(tx, review.reservationId)).reservation.status).toBe('confirmed');
      const done = await recordByAdmin(tx, review, {
        result: 'visited',
        skippedOptionIds: ['opt-clinic', 'opt-long'],
        now: later,
      });
      expect(done.ok && done.data.optionRefund).toMatchObject({ rejectedOptionNames: [] });
      const [reviewed] = await readOptionRefundRequests(tx, review.reservationId);
      expect(reviewed).toMatchObject({
        status: 'answered',
        escalatedAt: DUE,
        answeredAt: later,
        answeredByAdmin: true,
        rejectReason: null,
      });
    });
  });

  it('운영자가 노쇼로 대신 처리하면(S-111 ③ 4번) 기다리던 신청을 운영자 확인으로 넘기고, 이미 넘어온 신청은 그대로 둔다', async () => {
    await withRollback(async (tx) => {
      const adminId = await createTestUser(tx);
      const waiting = { ...(await requestedReservation(tx)), adminId };
      const recorded = await recordByAdmin(tx, waiting, { result: 'no_show' });
      expect(recorded.ok && recorded.data.optionRefund).toMatchObject({ escalated: true });
      expect((await readOptionRefundRequests(tx, waiting.reservationId))[0]).toMatchObject({
        status: 'admin_review',
        escalatedAt: NOW,
        answeredAt: null,
      });

      const review = { ...(await requestedReservation(tx)), adminId };
      await escalateOptionRefundRequest(tx, { requestId: review.requestId, now: DUE });
      const late = await recordByAdmin(tx, review, {
        result: 'no_show',
        now: new Date(DUE.getTime() + 60 * 60 * 1000),
      });
      expect(late.ok && late.data.optionRefund).toBeUndefined();
      expect((await readOptionRefundRequests(tx, review.reservationId))[0]).toMatchObject({
        status: 'admin_review',
        escalatedAt: DUE,
        answeredAt: null,
      });
    });
  });

  it('자동 처리(신청 답을 넘기지 않음)와, 원장님이 처리할 때 답 기한이 지난 신청은 그대로 둔다(S-111 ③, 12/13)', async () => {
    await withRollback(async (tx) => {
      const auto = await requestedReservation(tx);
      const recorded = await record(tx, auto.shop, auto.reservationId, 'visited');
      expect(recorded.ok && recorded.data.optionRefund).toBeUndefined();
      expect((await readOptionRefundRequests(tx, auto.reservationId))[0].status).toBe('pending');

      // 답 기한이 지난 신청은 운영자 확인이라, 신청한 옵션을 빼지 않아도 사유를 묻지 않고 그대로 둔다
      const late = await requestedReservation(tx);
      const lateRecorded = await recordByOwner(tx, late.shop, late.reservationId, {
        result: 'visited',
        now: DUE,
      });
      expect(lateRecorded.ok && lateRecorded.data.optionRefund).toBeUndefined();
      const [request] = await readOptionRefundRequests(tx, late.reservationId);
      expect(request).toMatchObject({ status: 'pending', answeredAt: null });
    });
  });
});
