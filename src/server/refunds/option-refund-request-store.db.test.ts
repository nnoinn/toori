// 받지 않은 옵션 환불 신청(S-111 ③, #825)의 DB 읽기·저장을 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// - 신청 규칙 값: 누구 예약인지(손님·샵), 방문 처리 값, 주문에 복사된 옵션(순서 그대로), 돌려준 옵션
// - 신청 넣기·읽기: 옵션마다 한 줄, 가장 최근 신청부터, 다른 예약의 신청은 섞이지 않음, 운영자가 대신 답했는지
// - 답을 기다리는 신청이 있으면 둘째 신청은 제약(open_unique)이 막는다(VISIT-07의 저장 몫)
// - 24시간 넘기기가 고르는 신청(답 기한과 같은 시각부터), 예약이 끝날 때 닫기는 그 예약의 답을 기다리는 신청만
// - 답하기·운영자 확인 넘기기는 답을 기다리는 신청만 한 번, 결제 값(끝난 환불 합계·진행 중 환불), 신청으로 돌려주는 환불 기록
// 신청할 수 있는지(시작 전·기한·남은 옵션)는 option-refund-request-rules.test.ts가, 함수 흐름은 option-refund-request.test.ts가 본다

import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  adminProfiles,
  optionRefundRequestItems,
  optionRefundRequests,
  orders,
  refunds,
  reservations,
  slots,
} from '@/db/schema';

import {
  createTestCustomer,
  createTestReservation,
  createTestShop,
  createTestUser,
  designerNamed,
} from '../../../tests/db/fixtures';
import {
  closeTestDb,
  describeDb,
  type TestTx,
  violatedConstraint,
  withRollback,
} from '../../../tests/db/test-db';
import {
  addOptionRequestRefund,
  answerOptionRefundRequest,
  closeOptionRefundRequests,
  escalateOptionRefundRequest,
  insertOptionRefundRequest,
  OPTION_REFUND_OPEN_UNIQUE,
  readDueOptionRefunds,
  readOptionRefundPayment,
  readOptionRefundRequests,
  readOptionRefundRequestTarget,
} from './option-refund-request-store';

const OPTIONS = [
  { id: 'opt-long', name: '기장 추가', amount: 5_000 },
  { id: 'opt-clinic', name: '클리닉', amount: 10_000, group: 'care' },
  { id: 'opt-parts', name: '파츠', amount: 3_000 },
];
const RECORDED = new Date('2026-11-01T11:30:00+09:00');
const FIRST = new Date('2026-11-01T12:00:00+09:00');
const SECOND = new Date('2026-11-01T14:00:00+09:00');
const DAY = 24 * 60 * 60 * 1000;

/** 방문 완료로 처리된 예약 하나(옵션 셋을 고르고, 방문 처리 때 파츠를 뺐다) */
async function setup(tx: TestTx) {
  const shop = await createTestShop(tx, { status: 'approved' });
  const { customerId } = await createTestCustomer(tx);
  const made = await createTestReservation(tx, shop, customerId, '10:00', '11:00', 'completed', {
    visitResult: 'visited',
    visitRecordedAt: RECORDED,
    skippedOptionIds: ['opt-parts'],
    skippedOptionsAmount: 3_000,
  });
  await tx
    .update(orders)
    .set({
      extraOptions: OPTIONS,
      optionsAmount: 18_000,
      amount: made.order.salePrice + 18_000,
    })
    .where(eq(orders.id, made.order.id));
  return {
    shop,
    customerId,
    reservationId: made.reservation.id,
    orderId: made.order.id,
    paidAmount: made.order.salePrice + 18_000,
    startAt: made.slot.startAt,
  };
}

/** 기장 추가·클리닉을 신청해 답을 기다리는 예약 */
async function requested(tx: TestTx) {
  const made = await setup(tx);
  const requestId = await insertOptionRefundRequest(tx, {
    reservationId: made.reservationId,
    optionIds: ['opt-long', 'opt-clinic'],
    requestedAt: FIRST,
    answerDueAt: new Date(FIRST.getTime() + DAY),
  });
  return { ...made, requestId };
}

const requestRow = async (tx: TestTx, requestId: string) => {
  const [row] = await tx
    .select()
    .from(optionRefundRequests)
    .where(eq(optionRefundRequests.id, requestId));
  return row;
};

describeDb('옵션 환불 신청 저장 (실제 DB)', () => {
  afterAll(closeTestDb);

  describe.each(['none', 'refund-designer-null'])('깨뜨리기 확인 %s', (mutant) => {
    beforeEach(() => {
      (globalThis as { __mutant?: string }).__mutant = mutant;
    });
    afterEach(() => {
      (globalThis as { __mutant?: string }).__mutant = undefined;
    });

    it('신청 규칙 값: 손님·샵, 방문 처리 값, 주문에 복사된 옵션(순서 그대로), 돌려준 옵션을 읽고, 잠가서도 읽는다', async () => {
      await withRollback(async (tx) => {
        const { shop, customerId, reservationId, startAt } = await setup(tx);
        const expected = {
          reservationId,
          customerId,
          shopId: shop.shopId,
          designerId: null,
          status: 'completed',
          visitResult: 'visited',
          startAt,
          visitRecordedAt: RECORDED,
          cancelledAt: null,
          voidedAt: null,
          orderOptions: OPTIONS,
          refundedOptionIds: ['opt-parts'],
        };
        expect(await readOptionRefundRequestTarget(tx, reservationId)).toEqual(expected);
        expect(await readOptionRefundRequestTarget(tx, reservationId, { lock: true })).toEqual(
          expected,
        );
        expect(await readOptionRefundRequestTarget(tx, crypto.randomUUID())).toBeNull();

        // 디자이너 계정이 다룰 수 있는지 보도록 그 매물의 디자이너도 읽는다(S-415)
        const minji = await designerNamed(tx, shop.shopId, '민지');
        await tx.update(slots).set(minji).where(eq(slots.shopId, shop.shopId));
        expect(await readOptionRefundRequestTarget(tx, reservationId)).toEqual({
          ...expected,
          designerId: minji.designerId,
        });
      });
    });
  });

  it('신청을 옵션마다 한 줄로 넣고, 가장 최근 신청부터 옵션마다 결과·운영자가 대신 답했는지와 함께 읽는다', async () => {
    await withRollback(async (tx) => {
      const { reservationId } = await setup(tx);
      const other = await setup(tx);

      // 첫 신청: 원장님이 답함(기장 추가 거절)
      const first = await insertOptionRefundRequest(tx, {
        reservationId,
        optionIds: ['opt-long'],
        requestedAt: FIRST,
        answerDueAt: new Date(FIRST.getTime() + DAY),
      });
      const ownerUser = await createTestUser(tx);
      await tx
        .update(optionRefundRequests)
        .set({
          status: 'answered',
          answeredAt: SECOND,
          answeredBy: ownerUser,
          rejectReason: '해 드렸어요',
        })
        .where(eq(optionRefundRequests.id, first));
      await tx
        .update(optionRefundRequestItems)
        .set({ result: 'rejected' })
        .where(eq(optionRefundRequestItems.requestId, first));
      // 둘째 신청: 답을 기다림
      const second = await insertOptionRefundRequest(tx, {
        reservationId,
        optionIds: ['opt-clinic'],
        requestedAt: SECOND,
        answerDueAt: new Date(SECOND.getTime() + DAY),
      });
      // 다른 예약의 신청은 섞이지 않는다
      await insertOptionRefundRequest(tx, {
        reservationId: other.reservationId,
        optionIds: ['opt-long', 'opt-clinic'],
        requestedAt: SECOND,
        answerDueAt: new Date(SECOND.getTime() + DAY),
      });

      expect(await readOptionRefundRequests(tx, reservationId)).toEqual([
        {
          id: second,
          status: 'pending',
          requestedAt: SECOND,
          answerDueAt: new Date(SECOND.getTime() + DAY),
          escalatedAt: null,
          answeredAt: null,
          answeredByAdmin: false,
          rejectReason: null,
          items: [{ optionId: 'opt-clinic', result: null }],
        },
        {
          id: first,
          status: 'answered',
          requestedAt: FIRST,
          answerDueAt: new Date(FIRST.getTime() + DAY),
          escalatedAt: null,
          answeredAt: SECOND,
          answeredByAdmin: false,
          rejectReason: '해 드렸어요',
          items: [{ optionId: 'opt-long', result: 'rejected' }],
        },
      ]);

      // 운영자 프로필이 있는 계정이 원장님으로 답해도 운영자가 대신 답한 것은 아니다(팀 시험 계정)
      await tx.insert(adminProfiles).values({ userId: ownerUser, name: '김운영' });
      const [, byOwner] = await readOptionRefundRequests(tx, reservationId);
      expect(byOwner.answeredByAdmin).toBe(false);
      expect(await readOptionRefundRequests(tx, crypto.randomUUID())).toEqual([]);
    });
  });

  it('답을 기다리는 신청이 있으면 둘째 신청은 open_unique 제약이 막는다', async () => {
    await withRollback(async (tx) => {
      const { reservationId } = await setup(tx);
      const input = {
        reservationId,
        optionIds: ['opt-long'],
        requestedAt: FIRST,
        answerDueAt: new Date(FIRST.getTime() + DAY),
      };
      await insertOptionRefundRequest(tx, input);
      expect(
        await violatedConstraint(tx, (t) =>
          insertOptionRefundRequest(t, {
            ...input,
            optionIds: ['opt-clinic'],
            requestedAt: SECOND,
          }),
        ),
      ).toBe(OPTION_REFUND_OPEN_UNIQUE);
    });
  });

  it('운영자가 대신 답하기: 넘어온 신청과 넘기기 전 기한이 지난 신청에 답하고 넘긴 시각을 남긴다. 원장님 답은 넘어온 신청을 바꾸지 못하고, 두 번째 답은 false', async () => {
    await withRollback(async (tx) => {
      const escalatedAt = new Date(FIRST.getTime() + DAY + 5 * 60 * 1000);
      const answeredAt = new Date(FIRST.getTime() + 2 * DAY);
      const adminUser = await createTestUser(tx);
      const { shop, reservationId, requestId } = await requested(tx);
      const overdue = await requested(tx);
      expect(await escalateOptionRefundRequest(tx, { requestId, now: escalatedAt })).toBe(true);
      const [review] = await readOptionRefundRequests(tx, reservationId);
      expect(review).toMatchObject({
        status: 'admin_review',
        escalatedAt,
        answeredAt: null,
        answeredByAdmin: false,
      });

      const answer = {
        requestId,
        refundedOptionIds: ['opt-clinic'],
        rejectedOptionIds: ['opt-long'],
        rejectReason: '사진으로 확인했어요',
        answeredBy: shop.createdBy,
        now: answeredAt,
      };
      // 원장님 답(byAdmin 없음)은 넘어온 신청을 바꾸지 못한다
      expect(await answerOptionRefundRequest(tx, answer)).toBe(false);
      const byAdmin = { ...answer, answeredBy: adminUser, byAdmin: true };
      expect(await answerOptionRefundRequest(tx, byAdmin)).toBe(true);
      const [answered] = await readOptionRefundRequests(tx, reservationId);
      expect(answered).toMatchObject({
        status: 'answered',
        escalatedAt,
        answeredAt,
        answeredByAdmin: true,
        rejectReason: '사진으로 확인했어요',
      });
      expect((await requestRow(tx, requestId)).answeredBy).toBe(adminUser);
      expect(await answerOptionRefundRequest(tx, { ...byAdmin, now: RECORDED })).toBe(false);
      expect((await requestRow(tx, requestId)).answeredAt).toEqual(answeredAt);

      // 넘기는 작업이 돌기 전: 답한 시각을 넘긴 시각으로 채워 운영자가 답한 것으로 읽힌다
      expect(
        await answerOptionRefundRequest(tx, { ...byAdmin, requestId: overdue.requestId }),
      ).toBe(true);
      const [late] = await readOptionRefundRequests(tx, overdue.reservationId);
      expect(late).toMatchObject({
        status: 'answered',
        escalatedAt: answeredAt,
        answeredByAdmin: true,
      });
    });
  });

  it('답하기: 신청은 답함(시각·계정·사유), 옵션마다 돌려줌·거절로 남기고, 두 번째 답이나 넘기기는 false로 바꾸지 않는다', async () => {
    await withRollback(async (tx) => {
      const { shop, reservationId, requestId } = await requested(tx);
      const other = await requested(tx);
      const answer = {
        requestId,
        refundedOptionIds: ['opt-clinic'],
        rejectedOptionIds: ['opt-long'],
        rejectReason: '기장은 해 드렸어요',
        answeredBy: shop.createdBy,
        now: SECOND,
      };
      expect(await answerOptionRefundRequest(tx, answer)).toBe(true);
      const [answered] = await readOptionRefundRequests(tx, reservationId);
      expect(answered).toMatchObject({
        status: 'answered',
        answeredAt: SECOND,
        rejectReason: '기장은 해 드렸어요',
      });
      expect((await requestRow(tx, requestId)).answeredBy).toBe(shop.createdBy);
      expect(new Map(answered.items.map((item) => [item.optionId, item.result]))).toEqual(
        new Map([
          ['opt-clinic', 'refunded'],
          ['opt-long', 'rejected'],
        ]),
      );

      expect(
        await answerOptionRefundRequest(tx, {
          ...answer,
          rejectReason: '바꾼 사유',
          now: RECORDED,
        }),
      ).toBe(false);
      expect(await escalateOptionRefundRequest(tx, { requestId, now: RECORDED })).toBe(false);
      expect(await requestRow(tx, requestId)).toMatchObject({
        status: 'answered',
        answeredAt: SECOND,
        rejectReason: '기장은 해 드렸어요',
      });
      // 다른 예약의 신청은 그대로다
      const [untouched] = await readOptionRefundRequests(tx, other.reservationId);
      expect(untouched.status).toBe('pending');
      expect(untouched.items.every((item) => item.result === null)).toBe(true);
    });
  });

  it('거절이 없으면 사유를 넘겨도 남기지 않고, 운영자 확인으로 넘긴 신청은 답하기로 바꾸지 않는다', async () => {
    await withRollback(async (tx) => {
      const all = await requested(tx);
      await answerOptionRefundRequest(tx, {
        requestId: all.requestId,
        refundedOptionIds: ['opt-long', 'opt-clinic'],
        rejectedOptionIds: [],
        rejectReason: '쓰지 않는 사유',
        answeredBy: all.shop.createdBy,
        now: SECOND,
      });
      expect((await requestRow(tx, all.requestId)).rejectReason).toBeNull();

      const escalated = await requested(tx);
      expect(
        await escalateOptionRefundRequest(tx, { requestId: escalated.requestId, now: SECOND }),
      ).toBe(true);
      expect(await requestRow(tx, escalated.requestId)).toMatchObject({
        status: 'admin_review',
        escalatedAt: SECOND,
      });
      expect(
        await answerOptionRefundRequest(tx, {
          requestId: escalated.requestId,
          refundedOptionIds: ['opt-long', 'opt-clinic'],
          rejectedOptionIds: [],
          rejectReason: null,
          answeredBy: escalated.shop.createdBy,
          now: SECOND,
        }),
      ).toBe(false);
    });
  });

  it('24시간 넘기기 대상: 답 기한과 같은 시각부터, 기한이 이른 것부터, 원장님 답을 기다리는 신청만 고른다', async () => {
    await withRollback(async (tx) => {
      // 이 테스트의 신청만 본다(같은 DB에 다른 신청이 있어도 섞이지 않게)
      const dueAt = new Date(FIRST.getTime() + DAY);
      const made = [];
      for (const answerDueAt of [
        dueAt,
        new Date(dueAt.getTime() - 1),
        new Date(dueAt.getTime() + 1),
      ]) {
        const { reservationId } = await setup(tx);
        const requestId = await insertOptionRefundRequest(tx, {
          reservationId,
          optionIds: ['opt-long'],
          requestedAt: FIRST,
          answerDueAt,
        });
        made.push({ requestId, reservationId });
      }
      const [onTime, earlier, later] = made;
      const answered = await requested(tx);
      await answerOptionRefundRequest(tx, {
        requestId: answered.requestId,
        refundedOptionIds: ['opt-long', 'opt-clinic'],
        rejectedOptionIds: [],
        rejectReason: null,
        answeredBy: answered.shop.createdBy,
        now: SECOND,
      });
      const escalated = await requested(tx);
      await escalateOptionRefundRequest(tx, { requestId: escalated.requestId, now: SECOND });
      const closed = await requested(tx);
      await closeOptionRefundRequests(tx, closed.reservationId);

      const mine = new Set(
        [onTime, earlier, later, answered, escalated, closed].map((row) => row.requestId),
      );
      const dueOf = async (now: Date) =>
        (await readDueOptionRefunds(tx, { now, limit: 1_000 })).filter((row) =>
          mine.has(row.requestId),
        );
      expect(await dueOf(dueAt)).toEqual([earlier, onTime]);
      expect(await dueOf(new Date(dueAt.getTime() - 2))).toEqual([]);
      expect(await readDueOptionRefunds(tx, { now: dueAt, limit: 1 })).toHaveLength(1);
    });
  });

  it('예약이 끝나면 그 예약의 답을 기다리던 신청(원장님 답 기다림·운영자 확인)만 닫고, 답한 신청·다른 예약은 그대로다', async () => {
    await withRollback(async (tx) => {
      const pending = await requested(tx);
      const other = await requested(tx);
      await closeOptionRefundRequests(tx, pending.reservationId);
      expect(await requestRow(tx, pending.requestId)).toMatchObject({
        status: 'closed',
        answeredAt: null,
        answeredBy: null,
        rejectReason: null,
      });
      const [closed] = await readOptionRefundRequests(tx, pending.reservationId);
      expect(closed.items.map((item) => item.result)).toEqual([null, null]);
      expect((await requestRow(tx, other.requestId)).status).toBe('pending');
      // 닫힌 신청은 답하기로도 넘기기로도 바꾸지 않는다
      expect(
        await escalateOptionRefundRequest(tx, { requestId: pending.requestId, now: SECOND }),
      ).toBe(false);

      const escalated = await requested(tx);
      await escalateOptionRefundRequest(tx, { requestId: escalated.requestId, now: SECOND });
      await closeOptionRefundRequests(tx, escalated.reservationId);
      // 운영자 확인으로 넘긴 시각은 기록으로 남는다
      expect(await requestRow(tx, escalated.requestId)).toMatchObject({
        status: 'closed',
        escalatedAt: SECOND,
      });

      const answered = await requested(tx);
      await answerOptionRefundRequest(tx, {
        requestId: answered.requestId,
        refundedOptionIds: [],
        rejectedOptionIds: ['opt-long', 'opt-clinic'],
        rejectReason: '해 드렸어요',
        answeredBy: answered.shop.createdBy,
        now: SECOND,
      });
      await closeOptionRefundRequests(tx, answered.reservationId);
      expect((await requestRow(tx, answered.requestId)).status).toBe('answered');
    });
  });

  it('결제 값: 결제액, 끝난 환불 합계, 이 주문에 진행 중인 환불이 있는지', async () => {
    await withRollback(async (tx) => {
      const { reservationId, orderId, paidAmount } = await setup(tx);
      const addRefund = (
        reason: 'admin_exception' | 'option_skipped',
        status: 'done' | 'requested',
      ) =>
        tx.insert(refunds).values({
          orderId,
          reservationId,
          reason,
          status,
          penaltyRate: 0,
          refundAmount: 3_000,
          penaltyAmount: 0,
          processedAt: status === 'done' ? SECOND : null,
        });
      expect(await readOptionRefundPayment(tx, reservationId)).toEqual({
        orderId,
        paidAmount,
        refundedAmount: 0,
        refundInProgress: false,
      });
      await addRefund('admin_exception', 'done');
      await addRefund('option_skipped', 'requested');
      expect(await readOptionRefundPayment(tx, reservationId)).toEqual({
        orderId,
        paidAmount,
        refundedAmount: 3_000,
        refundInProgress: true,
      });
      expect(await readOptionRefundPayment(tx, crypto.randomUUID())).toBeNull();
    });
  });

  it('신청으로 돌려주기: 예약의 돌려준 옵션에 더하고, 이 신청의 진행 중 옵션 환불을 하나만 넣는다. 돌려줄 돈이 없으면 넣지 않는다', async () => {
    await withRollback(async (tx) => {
      const { reservationId, orderId, requestId } = await requested(tx);
      const refund = {
        reservationId,
        orderId,
        requestId,
        skippedOptionIds: ['opt-clinic', 'opt-parts'],
        skippedOptionsAmount: 13_000,
        refundAmount: 10_000,
        now: SECOND,
      };
      await addOptionRequestRefund(tx, refund);
      const reservationOf = async () => {
        const [row] = await tx
          .select()
          .from(reservations)
          .where(eq(reservations.id, reservationId));
        return row;
      };
      expect(await reservationOf()).toMatchObject({
        skippedOptionIds: ['opt-clinic', 'opt-parts'],
        skippedOptionsAmount: 13_000,
      });
      expect(await tx.select().from(refunds).where(eq(refunds.optionRequestId, requestId))).toEqual(
        [
          expect.objectContaining({
            orderId,
            reservationId,
            reason: 'option_skipped',
            status: 'requested',
            penaltyRate: 0,
            penaltyAmount: 0,
            refundAmount: 10_000,
            createdAt: SECOND,
          }),
        ],
      );
      // 진행 중이면 '진행 중 환불은 예약에 하나'에도 같이 걸리므로, 끝난 환불로 바꿔 신청 하나에 하나만 본다
      await tx
        .update(refunds)
        .set({ status: 'done', processedAt: SECOND })
        .where(eq(refunds.optionRequestId, requestId));
      expect(await violatedConstraint(tx, (t) => addOptionRequestRefund(t, refund))).toBe(
        'refunds_option_request_unique',
      );

      const free = await requested(tx);
      await addOptionRequestRefund(tx, {
        ...refund,
        reservationId: free.reservationId,
        orderId: free.orderId,
        requestId: free.requestId,
        refundAmount: 0,
      });
      expect(
        await tx.select().from(refunds).where(eq(refunds.optionRequestId, free.requestId)),
      ).toEqual([]);
    });
  });
});
