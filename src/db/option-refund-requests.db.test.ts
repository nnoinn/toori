// 받지 않은 옵션 환불 신청(S-111 ③, 마이그레이션 0038, #844)을 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// - 신청 상태·답한 칸·운영자 확인·거절 사유의 모양을 DB가 막는다(닫힘은 답한 칸이 비어 있다, #844 12/13)
// - 답을 기다리는(기다림·운영자 확인) 신청은 예약 하나에 하나(VISIT-07의 DB 몫). 답하거나 닫히면 새로 신청할 수 있다
// - 신청한 옵션은 신청마다 한 번, 결과는 돌려줌·거절만. 신청이 지워지면 같이 지워진다
// - 옵션 돌려주기 환불: 신청 없이 방문 처리 때 돌려준 것은 예약 하나에 하나, 신청으로 돌려준 것은 신청 하나에 하나이고 사유는 옵션 돌려주기만
// 신청할 수 있는 예약·옵션인지와 거절 사유 길이는 저장 함수가 본다(함수 PR)

import { and, eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { optionRefundRequestItems, optionRefundRequests, refunds, reservations } from '@/db/schema';

import { createTestCustomer, createTestReservation, createTestShop } from '../../tests/db/fixtures';
import {
  closeTestDb,
  describeDb,
  type TestTx,
  violatedConstraint,
  withRollback,
} from '../../tests/db/test-db';

const REQUESTED = new Date('2026-11-01T13:00:00+09:00');
const DUE = new Date('2026-11-02T13:00:00+09:00');
const ANSWERED = new Date('2026-11-01T15:00:00+09:00');

/** 확정된 예약 하나와 그 주문 */
async function setup(tx: TestTx) {
  const shop = await createTestShop(tx, { status: 'approved' });
  const { userId, customerId } = await createTestCustomer(tx);
  const made = await createTestReservation(tx, shop, customerId, '10:00', '11:00', 'confirmed');
  return { userId, reservationId: made.reservation.id, orderId: made.order.id };
}

function requestRow(
  reservationId: string,
  values: Partial<typeof optionRefundRequests.$inferInsert> = {},
) {
  return { reservationId, requestedAt: REQUESTED, answerDueAt: DUE, ...values };
}

/** 옵션 돌려주기 환불 한 줄(끝남) */
function optionRefund(
  orderId: string,
  reservationId: string,
  values: Partial<typeof refunds.$inferInsert> = {},
) {
  return {
    orderId,
    reservationId,
    reason: 'option_skipped',
    status: 'done',
    penaltyRate: 0,
    refundAmount: 5_000,
    penaltyAmount: 0,
    processedAt: ANSWERED,
    ...values,
  };
}

describeDb('옵션 환불 신청 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('신청 상태·답한 칸·운영자 확인·거절 사유의 모양을 DB가 막는다', async () => {
    await withRollback(async (tx) => {
      const { userId, reservationId } = await setup(tx);
      const request = (values: Partial<typeof optionRefundRequests.$inferInsert>) =>
        violatedConstraint(tx, (t) =>
          t.insert(optionRefundRequests).values(requestRow(reservationId, values)),
        );

      expect(await request({ status: 'rejected' })).toBe('option_refund_requests_status_check');
      expect(await request({ answerDueAt: REQUESTED })).toBe('option_refund_requests_due_check');
      // 답했으면 답한 시각·계정이 다 있고, 답하지 않았으면 비어 있다
      expect(await request({ status: 'answered', answeredAt: ANSWERED })).toBe(
        'option_refund_requests_answered_check',
      );
      expect(await request({ status: 'answered' })).toBe('option_refund_requests_answered_check');
      expect(await request({ answeredAt: ANSWERED, answeredBy: userId })).toBe(
        'option_refund_requests_answered_check',
      );
      expect(await request({ status: 'closed', answeredAt: ANSWERED, answeredBy: userId })).toBe(
        'option_refund_requests_answered_check',
      );
      // 운영자 확인이면 넘긴 시각이 있다
      expect(await request({ status: 'admin_review' })).toBe(
        'option_refund_requests_escalated_check',
      );
      // 거절 사유는 답한 신청에만, 빈 글자 없이
      expect(await request({ rejectReason: '시술했어요' })).toBe(
        'option_refund_requests_reject_reason_check',
      );
      expect(
        await request({
          status: 'answered',
          answeredAt: ANSWERED,
          answeredBy: userId,
          rejectReason: '  ',
        }),
      ).toBe('option_refund_requests_reject_reason_check');

      // 답한 신청(거절 사유 있음)과 닫힌 신청은 들어간다
      expect(
        await request({
          status: 'answered',
          answeredAt: ANSWERED,
          answeredBy: userId,
          escalatedAt: DUE,
          rejectReason: '시술했어요',
        }),
      ).toBeUndefined();
      expect(await request({ status: 'closed', escalatedAt: DUE })).toBeUndefined();
    });
  });

  it('답을 기다리는 신청은 예약 하나에 하나이고, 답하거나 닫히면 새로 신청할 수 있다', async () => {
    await withRollback(async (tx) => {
      const { userId, reservationId } = await setup(tx);
      const [first] = await tx
        .insert(optionRefundRequests)
        .values(requestRow(reservationId))
        .returning({ id: optionRefundRequests.id, status: optionRefundRequests.status });
      expect(first.status).toBe('pending');
      const another = () =>
        violatedConstraint(tx, (t) =>
          t.insert(optionRefundRequests).values(requestRow(reservationId)),
        );

      expect(await another()).toBe('option_refund_requests_open_unique');
      // 운영자 확인으로 넘어가도 아직 답을 기다린다
      await tx
        .update(optionRefundRequests)
        .set({ status: 'admin_review', escalatedAt: DUE })
        .where(eq(optionRefundRequests.id, first.id));
      expect(await another()).toBe('option_refund_requests_open_unique');

      await tx
        .update(optionRefundRequests)
        .set({ status: 'answered', answeredAt: ANSWERED, answeredBy: userId })
        .where(eq(optionRefundRequests.id, first.id));
      expect(await another()).toBeUndefined();
      // 새 신청은 예약이 다른 길로 끝나면 닫힌다. 닫힌 뒤에도 새로 신청할 수 있다(받을지는 저장 함수가 본다)
      await tx
        .update(optionRefundRequests)
        .set({ status: 'closed' })
        .where(
          and(
            eq(optionRefundRequests.reservationId, reservationId),
            eq(optionRefundRequests.status, 'pending'),
          ),
        );
      expect(await another()).toBeUndefined();
    });
  });

  it('신청한 옵션은 신청마다 한 번, 결과는 돌려줌·거절만이고, 예약을 지우면 신청과 옵션이 같이 지워진다', async () => {
    await withRollback(async (tx) => {
      const { reservationId } = await setup(tx);
      const [request] = await tx
        .insert(optionRefundRequests)
        .values(requestRow(reservationId))
        .returning({ id: optionRefundRequests.id });
      const item = (optionId: string, result: string | null = null) =>
        violatedConstraint(tx, (t) =>
          t.insert(optionRefundRequestItems).values({ requestId: request.id, optionId, result }),
        );

      expect(await item('opt-1')).toBeUndefined();
      expect(await item('opt-1')).toBe('option_refund_request_items_pkey');
      expect(await item('opt-2', 'skipped')).toBe('option_refund_request_items_result_check');
      expect(await item('opt-2', 'refunded')).toBeUndefined();
      expect(await item('opt-3', 'rejected')).toBeUndefined();

      // 앱은 예약을 지우지 않는다. 시드·테스트 정리가 지울 때 같이 지워진다
      await tx.delete(reservations).where(eq(reservations.id, reservationId));
      expect(
        await tx
          .select()
          .from(optionRefundRequests)
          .where(eq(optionRefundRequests.reservationId, reservationId)),
      ).toEqual([]);
      expect(
        await tx
          .select()
          .from(optionRefundRequestItems)
          .where(eq(optionRefundRequestItems.requestId, request.id)),
      ).toEqual([]);
    });
  });

  it('옵션 돌려주기 환불: 방문 처리 때 것은 예약 하나에 하나, 신청으로 돌려준 것은 신청 하나에 하나이고 사유는 옵션 돌려주기만', async () => {
    await withRollback(async (tx) => {
      const { reservationId, orderId } = await setup(tx);
      const [first, second] = await tx
        .insert(optionRefundRequests)
        .values([requestRow(reservationId, { status: 'closed' }), requestRow(reservationId)])
        .returning({ id: optionRefundRequests.id });
      const refund = (values: Partial<typeof refunds.$inferInsert> = {}) =>
        violatedConstraint(tx, (t) =>
          t.insert(refunds).values(optionRefund(orderId, reservationId, values)),
        );

      // 방문 처리 때 돌려준 것(신청 없음)은 하나
      expect(await refund()).toBeUndefined();
      expect(await refund()).toBe('refunds_option_skipped_unique');
      // 신청으로 돌려준 것은 신청마다 하나. 같은 예약에 방문 처리 때 것과 같이 있을 수 있다
      expect(await refund({ optionRequestId: first.id })).toBeUndefined();
      expect(await refund({ optionRequestId: first.id })).toBe('refunds_option_request_unique');
      expect(await refund({ optionRequestId: second.id })).toBeUndefined();
      // 신청으로 돌려준 것은 옵션 돌려주기 사유만
      expect(
        await refund({
          optionRequestId: second.id,
          reason: 'customer_cancel',
          penaltyRate: 30,
        }),
      ).toBe('refunds_option_request_check');
    });
  });
});
