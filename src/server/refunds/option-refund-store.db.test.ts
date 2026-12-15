// 하지 않은 옵션 돌려주기(S-111 ②, #659)의 저장을 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// 방문 처리(recordVisitInTx)가 남긴 진행 중 옵션 환불을 읽고(포트원에 보낼 값·알림에 쓸 옵션 이름), 정리 작업이 오래된 것만 고르고,
// 끝낼 때 기록·포트원 상태를 바꾸고 두 번 끝내지 않는지 본다. 손님 신청(S-111 ③)으로 돌려주는 환불은 방문 처리 환불과 섞이지 않는지 본다.

import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { orders, refunds } from '@/db/schema';
import { recordVisitInTx } from '@/server/visits/visit-store';

import {
  createTestCustomer,
  createTestReservation,
  createTestShop,
} from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../tests/db/test-db';
import {
  addOptionRequestRefund,
  answerOptionRefundRequest,
  insertOptionRefundRequest,
} from './option-refund-request-store';
import {
  finishOptionRefund,
  readOptionRefund,
  readOptionRequestRefund,
  readStaleOptionRefunds,
} from './option-refund-store';

// 매물은 한국 시간 11/1 10:00~11:00(fixtures의 testSlot 날짜). 방문 처리는 시작 뒤에 한다
const NOW = new Date('2026-11-01T12:00:00+09:00');
const LATER = new Date('2026-11-01T12:30:00+09:00');

// 손님이 고른 옵션: 기장(묶음) 5,000원 + 클리닉 10,000원 + 파츠 2,000원
const LONG = { id: 'opt-long', name: '기장 추가(어깨 아래)', amount: 5_000, group: '기장' };
const CLINIC = { id: 'opt-clinic', name: '클리닉', amount: 10_000 };
const PARTS = { id: 'opt-parts', name: '파츠', amount: 2_000, group: '' };

/** 옵션 셋을 고른 예약을 방문 처리하면서 skippedOptionIds를 뺀다. 결제액은 판매가 + 17,000원 */
async function visitedWithSkipped(tx: TestTx, skippedOptionIds: string[], now = NOW) {
  const shop = await createTestShop(tx, { status: 'approved' });
  const { customerId } = await createTestCustomer(tx);
  const made = await createTestReservation(tx, shop, customerId, '10:00', '11:00', 'confirmed');
  const paidAmount = made.order.salePrice + 17_000;
  await tx
    .update(orders)
    .set({ extraOptions: [LONG, CLINIC, PARTS], optionsAmount: 17_000, amount: paidAmount })
    .where(eq(orders.id, made.order.id));
  const visit = await recordVisitInTx(tx, {
    shopId: shop.shopId,
    reservationId: made.reservation.id,
    result: 'visited',
    recordedBy: shop.createdBy,
    now,
    skippedOptionIds,
  });
  expect(visit.ok).toBe(true);
  return { made, paidAmount, shop };
}

describeDb('하지 않은 옵션 돌려주기 저장 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('진행 중 옵션 환불을 포트원에 보낼 값과 뺀 옵션 이름(주문 순서)으로 읽는다', async () => {
    await withRollback(async (tx) => {
      const { made, paidAmount } = await visitedWithSkipped(tx, ['opt-parts', 'opt-long']);
      // 이 주문에서 이미 돌려준 금액(끝난 환불만 더한다)
      await tx.insert(refunds).values({
        orderId: made.order.id,
        reservationId: made.reservation.id,
        reason: 'admin_exception',
        status: 'done',
        penaltyRate: 0,
        refundAmount: 1_000,
        penaltyAmount: 0,
        processedAt: NOW,
      });

      expect(await readOptionRefund(tx, made.reservation.id)).toEqual({
        reservationId: made.reservation.id,
        orderId: made.order.id,
        paymentId: made.order.paymentId,
        paidAmount,
        refundedAmount: 1_000,
        refundAmount: 7_000,
        optionRequestId: null,
        optionNames: ['기장 추가(어깨 아래)', '파츠'],
      });
    });
  });

  it('옵션을 빼지 않은 방문이나 끝난 옵션 환불은 읽지 않는다(null)', async () => {
    await withRollback(async (tx) => {
      const plain = await visitedWithSkipped(tx, []);
      expect(await readOptionRefund(tx, plain.made.reservation.id)).toBeNull();

      const { made } = await visitedWithSkipped(tx, ['opt-clinic']);
      await finishOptionRefund(tx, {
        reservationId: made.reservation.id,
        orderId: made.order.id,
        refundAmount: 10_000,
        fullyRefunded: false,
        pgCancellationId: null,
        reviewReason: null,
        now: LATER,
      });
      expect(await readOptionRefund(tx, made.reservation.id)).toBeNull();
    });
  });

  it('정리 작업: 기준 시각보다 먼저 시작한 진행 중 옵션 환불만, 오래된 것부터 고른다(운영자 [다시 시도]는 그 예약 것만)', async () => {
    await withRollback(async (tx) => {
      const older = await visitedWithSkipped(tx, ['opt-long'], NOW);
      const newer = await visitedWithSkipped(tx, ['opt-clinic'], LATER);
      // 다른 사유의 진행 중 환불(무효)은 고르지 않는다
      const voided = await visitedWithSkipped(tx, []);
      await tx.insert(refunds).values({
        orderId: voided.made.order.id,
        reservationId: voided.made.reservation.id,
        reason: 'void',
        status: 'requested',
        penaltyRate: 0,
        refundAmount: 3_000,
        penaltyAmount: 0,
        createdAt: NOW,
      });

      const ids = async (requestedBefore: Date) =>
        (await readStaleOptionRefunds(tx, { requestedBefore, limit: 1000 }))
          .map((row) => row.reservationId)
          .filter((id) => [older, newer, voided].some(({ made }) => made.reservation.id === id));
      expect(await ids(new Date(LATER.getTime() + 1))).toEqual([
        older.made.reservation.id,
        newer.made.reservation.id,
      ]);
      // 기준 시각에 딱 시작한 것은 아직 고르지 않는다
      expect(await ids(LATER)).toEqual([older.made.reservation.id]);
      expect(await ids(NOW)).toEqual([]);
      // 운영자 [다시 시도]: 예약을 주면 그 예약 것만
      const one = await readStaleOptionRefunds(tx, {
        requestedBefore: new Date(LATER.getTime() + 1),
        limit: 1000,
        reservationId: newer.made.reservation.id,
      });
      expect(one.map((row) => row.reservationId)).toEqual([newer.made.reservation.id]);
    });
  });

  it('끝내기: 기록을 끝냄·실제 금액·포트원 취소 번호·확인 이유·처리 시각으로 바꾸고, 포트원 상태는 부분 취소. 두 번째는 false', async () => {
    await withRollback(async (tx) => {
      const { made } = await visitedWithSkipped(tx, ['opt-clinic']);
      const finish = () =>
        finishOptionRefund(tx, {
          reservationId: made.reservation.id,
          orderId: made.order.id,
          refundAmount: 9_000,
          fullyRefunded: false,
          pgCancellationId: 'c-option',
          reviewReason: '포트원 환불액 9000원이 계산한 10000원과 달라요',
          now: LATER,
        });

      expect(await finish()).toBe(true);
      const rows = await tx
        .select()
        .from(refunds)
        .where(eq(refunds.reservationId, made.reservation.id));
      expect(rows).toEqual([
        expect.objectContaining({
          reason: 'option_skipped',
          status: 'done',
          refundAmount: 9_000,
          pgCancellationId: 'c-option',
          reviewReason: '포트원 환불액 9000원이 계산한 10000원과 달라요',
          processedAt: LATER,
        }),
      ]);
      const [order] = await tx.select().from(orders).where(eq(orders.id, made.order.id));
      expect(order.pgStatus).toBe('PARTIAL_CANCELLED');

      expect(await finish()).toBe(false);
    });
  });

  it('끝내기: 결제액을 모두 돌려줬으면 포트원 상태는 취소, 포트원을 부르지 않았으면 그대로', async () => {
    await withRollback(async (tx) => {
      const full = await visitedWithSkipped(tx, ['opt-clinic']);
      await finishOptionRefund(tx, {
        reservationId: full.made.reservation.id,
        orderId: full.made.order.id,
        refundAmount: 10_000,
        fullyRefunded: true,
        pgCancellationId: 'c-option',
        reviewReason: null,
        now: LATER,
      });
      const [cancelled] = await tx.select().from(orders).where(eq(orders.id, full.made.order.id));
      expect(cancelled.pgStatus).toBe('CANCELLED');

      const seed = await visitedWithSkipped(tx, ['opt-clinic']);
      await finishOptionRefund(tx, {
        reservationId: seed.made.reservation.id,
        orderId: seed.made.order.id,
        refundAmount: 10_000,
        fullyRefunded: false,
        pgCancellationId: null,
        reviewReason: null,
        now: LATER,
      });
      const [untouched] = await tx.select().from(orders).where(eq(orders.id, seed.made.order.id));
      expect(untouched.pgStatus).toBeNull();
    });
  });

  it('손님 신청(S-111 ③)으로 돌려주는 환불은 그 신청에서 돌려주기로 한 옵션만 이름으로 읽고, 방문 처리 환불과 따로 끝낸다', async () => {
    await withRollback(async (tx) => {
      // 방문 처리 때 파츠 2,000원을 빼서 이미 돌려줬고, 손님이 기장·클리닉을 신청해 원장님이 클리닉만 돌려주기로 했다
      const { made, paidAmount, shop } = await visitedWithSkipped(tx, ['opt-parts']);
      const reservationId = made.reservation.id;
      const orderId = made.order.id;
      const finish = (optionRequestId: string | null, refundAmount: number) =>
        finishOptionRefund(tx, {
          reservationId,
          orderId,
          optionRequestId,
          refundAmount,
          fullyRefunded: false,
          pgCancellationId: null,
          reviewReason: null,
          now: LATER,
        });
      expect(await finish(null, 2_000)).toBe(true);
      const requestId = await insertOptionRefundRequest(tx, {
        reservationId,
        optionIds: ['opt-long', 'opt-clinic'],
        requestedAt: NOW,
        answerDueAt: new Date(NOW.getTime() + 24 * 60 * 60 * 1000),
      });
      await answerOptionRefundRequest(tx, {
        requestId,
        refundedOptionIds: ['opt-clinic'],
        rejectedOptionIds: ['opt-long'],
        rejectReason: '기장은 해 드렸어요',
        answeredBy: shop.createdBy,
        now: LATER,
      });
      await addOptionRequestRefund(tx, {
        reservationId,
        orderId,
        requestId,
        skippedOptionIds: ['opt-clinic', 'opt-parts'],
        skippedOptionsAmount: 12_000,
        refundAmount: 10_000,
        now: LATER,
      });

      expect(await readOptionRefund(tx, reservationId)).toBeNull();
      const target = {
        reservationId,
        orderId,
        paymentId: made.order.paymentId,
        paidAmount,
        refundedAmount: 2_000,
        refundAmount: 10_000,
        optionRequestId: requestId,
        optionNames: ['클리닉'],
      };
      expect(await readOptionRequestRefund(tx, requestId)).toEqual(target);
      // 정리 작업·운영자 [다시 시도]도 신청 환불을 같은 모양으로 읽는다
      expect(
        await readStaleOptionRefunds(tx, {
          requestedBefore: new Date(LATER.getTime() + 1),
          limit: 1000,
          reservationId,
        }),
      ).toEqual([target]);

      // 방문 처리 환불로 끝내려 하면 신청 환불은 건드리지 않는다
      expect(await finish(null, 10_000)).toBe(false);
      expect(await finish(requestId, 10_000)).toBe(true);
      expect(await readOptionRequestRefund(tx, requestId)).toBeNull();
    });
  });
});
