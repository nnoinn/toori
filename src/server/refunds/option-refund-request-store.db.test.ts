// 받지 않은 옵션 환불 신청(S-111 ③, #825)의 DB 읽기·저장을 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// - 신청 규칙 값: 누구 예약인지(손님·샵), 방문 처리 값, 주문에 복사된 옵션(순서 그대로), 돌려준 옵션
// - 신청 넣기·읽기: 옵션마다 한 줄, 가장 최근 신청부터, 다른 예약의 신청은 섞이지 않음, 운영자가 대신 답했는지
// - 답을 기다리는 신청이 있으면 둘째 신청은 제약(open_unique)이 막는다(VISIT-07의 저장 몫)
// 신청할 수 있는지(시작 전·기한·남은 옵션)는 option-refund-request-rules.test.ts가, 함수 흐름은 option-refund-request.test.ts가 본다

import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { adminProfiles, optionRefundRequestItems, optionRefundRequests, orders } from '@/db/schema';

import {
  createTestCustomer,
  createTestReservation,
  createTestShop,
  createTestUser,
} from '../../../tests/db/fixtures';
import {
  closeTestDb,
  describeDb,
  type TestTx,
  violatedConstraint,
  withRollback,
} from '../../../tests/db/test-db';
import {
  insertOptionRefundRequest,
  OPTION_REFUND_OPEN_UNIQUE,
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
  return { shop, customerId, reservationId: made.reservation.id, startAt: made.slot.startAt };
}

describeDb('옵션 환불 신청 저장 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('신청 규칙 값: 손님·샵, 방문 처리 값, 주문에 복사된 옵션(순서 그대로), 돌려준 옵션을 읽고, 잠가서도 읽는다', async () => {
    await withRollback(async (tx) => {
      const { shop, customerId, reservationId, startAt } = await setup(tx);
      const expected = {
        reservationId,
        customerId,
        shopId: shop.shopId,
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
          answeredAt: SECOND,
          answeredByAdmin: false,
          rejectReason: '해 드렸어요',
          items: [{ optionId: 'opt-long', result: 'rejected' }],
        },
      ]);

      // 운영자 계정이 답했으면 answeredByAdmin
      const adminUser = await createTestUser(tx);
      await tx.insert(adminProfiles).values({ userId: adminUser, name: '김운영' });
      await tx
        .update(optionRefundRequests)
        .set({ answeredBy: adminUser })
        .where(eq(optionRefundRequests.id, first));
      const [, answered] = await readOptionRefundRequests(tx, reservationId);
      expect(answered.answeredByAdmin).toBe(true);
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
});
