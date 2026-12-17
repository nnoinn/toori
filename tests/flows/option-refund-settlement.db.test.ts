// FLOW-08 받지 않은 옵션 환불 신청 → 정산(docs/test-scenarios.md 16장, S-111 ③): 신청하면 정산이 보류되고, 원장님이 거절하면
// 거절한 때부터 영업일 48시간 안에는 이의제기를 받고 그동안 정산하지 않는다. 원장님이 24시간 안에 답하지 않으면 운영자가 대신 답한다.
// 서버 흐름 테스트(②): 화면이 부르는 실제 서버 함수를 테스트 DB에서 차례로 부르고, 바깥 서비스와 시각만 가짜(./fakes.ts)로 바꾼다.
// 손님 예약까지는 FLOW-01과 같은 실제 결제 흐름이고(./booking.ts), 고른 옵션은 결제한 주문에 바로 넣는다(옵션 고르기는 여기서 보지 않는다).
// 기댓값은 규칙 문서의 숫자와 문장 그대로다.
// - 이의제기 접수 기한: CLAUDE.md(X-206) 영업일 기준 48시간. 11/1(일) 16:30 방문 처리 → 11/4(수) 0시
// - 거절 뒤 기한: #825 12/11 결정 "거절된 때부터 영업일 48시간". 11/4(수) 19:00 거절 → 11/6(금) 19:00
// - 답을 기다리는 동안은 이의제기 중과 같게 보류한다(12/10·12/13 결정). 지급일은 매주 목요일
// - 금액: docs/settlement-examples.md 3장의 수수료(결제 수수료 3.0% 가정). 예약 금액 55,000원 − 1,650원 − VAT 165원 = 53,185원.
//   옵션 10,000원을 돌려주면 정산 기준 금액은 45,000원 − 1,350원 − VAT 135원 = 43,515원
// - 운영자 답: docs/stage3-spec.md S-111 ③ 4번. 24시간이 지나면 넘어가고, 운영자 답은 원장님 답과 같은 결과로 남는다

import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';

import { getDb } from '@/db';
import {
  adminActions,
  orders,
  profiles,
  reservations,
  settlementItems,
  settlements,
} from '@/db/schema';
import { getCustomerWithdrawalCheck } from '@/server/accounts/withdrawal';
import { getDisputeStatus, submitDispute } from '@/server/disputes/dispute';
import { listMyNotifications } from '@/server/notifications/inbox';
import { escalateDueOptionRefunds } from '@/server/refunds';
import { answerOptionRefundAsAdmin } from '@/server/refunds/admin-option-refund';
import { requestOptionRefund, respondOptionRefund } from '@/server/refunds/option-refund-request';
import { runSettlementBatch } from '@/server/settlements/batch';
import { getSettlementItems } from '@/server/settlements/get-settlement-items';
import { recordVisitAsAdmin } from '@/server/visits/admin-visit';
import { recordVisit } from '@/server/visits/record-visit';

import { createTestCustomer, createTestShop, createTestUser } from '../db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../db/test-db';
import { bookSlot, enablePush } from './booking';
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

const kst = (dateTime: string) => new Date(`${dateTime}+09:00`);

/** 서비스는 11/1(일) 15:00~16:00, 손님은 10/31에 예약했다(FLOW-05와 같다) */
const TIMES = {
  startAt: kst('2026-11-01T15:00:00'),
  endAt: kst('2026-11-01T16:00:00'),
  publishAt: kst('2026-10-30T15:00:00'),
  browseAt: kst('2026-10-31T10:00:00'),
  paidAt: kst('2026-10-31T10:05:00'),
};
const VISIT_AT = kst('2026-11-01T16:30:00');
/** 손님이 옵션 환불을 신청한 시각(기한 11/4 0시 안) */
const REQUEST_AT = kst('2026-11-03T20:00:00');
/** 원장님이 거절한 시각(원래 이의제기 기한이 지난 뒤, 답 기한 24시간 안) */
const REJECT_AT = kst('2026-11-04T19:00:00');
/** 답 기한(11/4 20:00)이 지나 예약 작업이 운영자 확인으로 넘긴 시각과 운영자가 답한 시각 */
const ESCALATE_AT = kst('2026-11-04T20:05:00');
const ADMIN_ANSWER_AT = kst('2026-11-04T21:00:00');
const FIRST_PAYOUT_RUN = kst('2026-11-05T00:30:00');
const NEXT_PAYOUT_RUN = kst('2026-11-12T00:30:00');
const PAYMENT_FEE_RATE = 3;
const REJECT_REASON = '기장 추가까지 시술했어요';
/** 운영자가 대신 답했을 때 원장님 알림의 제목 */
const ADMIN_ANSWERED = '운영자가 옵션 환불 신청에 답했어요';

/**
 * 옵션(기장 추가 10,000원)을 골라 예약하고 방문 완료로 처리된 예약에 손님이 그 옵션의 환불을 신청한 상태.
 * beforeVisitAt을 주면 방문 처리 전에 그 시각에 신청한다
 */
async function requested(tx: TestTx, { beforeVisitAt }: { beforeVisitAt?: Date } = {}) {
  flow.db = tx;
  const shop = await createTestShop(tx, { status: 'approved' });
  const customer = await createTestCustomer(tx);
  const endpoint = await enablePush(tx, customer.userId, 'customer');
  const { reservationId } = await bookSlot(tx, { shop, customer, ...TIMES });
  const [{ orderId }] = await tx
    .select({ orderId: reservations.orderId })
    .from(reservations)
    .where(eq(reservations.id, reservationId));
  await tx
    .update(orders)
    .set({
      extraOptions: [{ id: 'opt-long', name: '기장 추가', amount: 10_000 }],
      optionsAmount: 10_000,
      amount: 55_000,
    })
    .where(eq(orders.id, orderId));

  if (!beforeVisitAt) {
    flow.now = VISIT_AT;
    signIn(shop.createdBy, 'owner');
    dataOf(await recordVisit({ reservationId, result: 'visited' }));
  }

  flow.now = beforeVisitAt ?? REQUEST_AT;
  signIn(customer.userId, 'customer');
  const { requestId } = dataOf(
    await requestOptionRefund({ reservationId, optionIds: ['opt-long'] }),
  );
  await runAfterTasks();
  flow.pushes = [];
  return { shop, customer, endpoint, reservationId, orderId, requestId };
}

/** 포트원에 있는 결제도 옵션을 더한 금액(55,000원)으로 맞춘다 */
async function paidWithOption(tx: TestTx, orderId: string) {
  const [{ paymentId }] = await tx
    .select({ paymentId: orders.paymentId })
    .from(orders)
    .where(eq(orders.id, orderId));
  paidOnPortOne(paymentId, 55_000, TIMES.paidAt);
  return paymentId;
}

/** 운영자로 로그인한다 */
async function signInAsAdmin(tx: TestTx) {
  const adminId = await createTestUser(tx);
  await tx.update(profiles).set({ isAdmin: true }).where(eq(profiles.id, adminId));
  signIn(adminId, 'admin');
  return adminId;
}

/** 원장님이 24시간 안에 답하지 않아 예약 작업이 운영자 확인으로 넘긴 신청과, 운영자로 로그인한 상태 */
async function escalated(tx: TestTx) {
  const made = await requested(tx);
  const paymentId = await paidWithOption(tx, made.orderId);

  flow.now = ESCALATE_AT;
  await escalateDueOptionRefunds(getDb(), flow.now);
  await runAfterTasks();
  expect(flow.pushes.map((push) => push.title)).toEqual(['옵션 환불 신청은 운영자가 확인할게요']);
  flow.pushes = [];
  // 넘어간 신청에는 원장님이 답할 수 없다
  signIn(made.shop.createdBy, 'owner');
  expect(
    await respondOptionRefund({
      reservationId: made.reservationId,
      requestId: made.requestId,
      refundOptionIds: ['opt-long'],
    }),
  ).toMatchObject({ ok: false, error: { code: 'NOT_PENDING' } });

  const adminId = await signInAsAdmin(tx);
  flow.now = ADMIN_ANSWER_AT;
  return { ...made, paymentId, adminId };
}

/** 원장님 알림함에서 그 제목의 알림 본문. 원장님으로 로그인한 상태가 된다 */
async function ownerAlerts(made: Requested, title: string) {
  signIn(made.shop.createdBy, 'owner');
  const inbox = dataOf(await listMyNotifications(undefined, 'owner'));
  return inbox.items.filter((item) => item.title === title).map((item) => item.body);
}

type Requested = Awaited<ReturnType<typeof requested>>;

/** 원장님이 신청한 옵션을 모두 거절한다 */
async function reject(made: Requested) {
  flow.now = REJECT_AT;
  signIn(made.shop.createdBy, 'owner');
  dataOf(
    await respondOptionRefund({
      reservationId: made.reservationId,
      requestId: made.requestId,
      refundOptionIds: [],
      rejectReason: REJECT_REASON,
    }),
  );
  await runAfterTasks();
}

/** 원장님 정산 내역(S-502)에서 이 거래 한 줄 */
async function ownerSettlementRow(made: Requested) {
  signIn(made.shop.createdBy, 'owner');
  const list = dataOf(
    await getSettlementItems({ shopId: made.shop.shopId, from: '2026-11-01', to: '2026-11-30' }),
  );
  return list.items.find((item) => item.reservationId === made.reservationId);
}

/** 이 거래의 정산 줄과 그 정산 묶음의 지급일 */
const settled = (tx: TestTx, orderId: string) =>
  tx
    .select({
      baseAmount: settlementItems.baseAmount,
      payoutAmount: settlementItems.payoutAmount,
      payoutDate: settlements.periodEnd,
    })
    .from(settlementItems)
    .leftJoin(settlements, eq(settlements.id, settlementItems.settlementId))
    .where(eq(settlementItems.orderId, orderId));

describeDb('FLOW-08 옵션 환불 신청 → 정산 (서버 흐름, 실제 DB)', () => {
  beforeEach(() => {
    resetFlow();
    // 결제 시작은 포트원 상점 값이 있어야 결제창 값을 돌려준다. 가짜 값이고 포트원은 부르지 않는다
    vi.stubEnv('NEXT_PUBLIC_PORTONE_STORE_ID', 'store-flow-test');
    vi.stubEnv('NEXT_PUBLIC_PORTONE_CHANNEL_KEY', 'channel-flow-test');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });
  afterAll(closeTestDb);

  it('신청 → 정산 보류·탈퇴 막힘 → 원래 기한이 지난 뒤 거절 → 그 주 목요일에 묶이지 않음 → 거절 뒤 기한까지 이의제기를 받음 → 다음 목요일 정산', async () => {
    await withRollback(async (tx) => {
      const made = await requested(tx);

      // 1. 답을 기다리는 동안: 손님은 탈퇴할 수 없고, 원장님 정산 내역에는 이의제기 중처럼 보류로 보인다
      expect(dataOf(await getCustomerWithdrawalCheck()).blockers).toEqual([
        { code: 'OPEN_OPTION_REFUND', count: 1 },
      ]);
      expect(await ownerSettlementRow(made)).toMatchObject({
        status: 'held',
        hold: { reason: 'dispute', receivedAt: REQUEST_AT.toISOString() },
        payoutDate: null,
      });

      // 2. 원장님이 원래 기한(11/4 0시)이 지난 뒤 거절한다. 손님에게 거절한 때부터 센 이의제기 기한을 알린다
      await reject(made);
      expect(flow.pushes).toEqual([
        expect.objectContaining({
          endpoint: made.endpoint,
          title: '원장님이 옵션 환불 신청을 거절했어요',
          body: '커트 · 11/1(일) 15:00 · 거절한 옵션: 기장 추가. 11/6(금) 19:00까지 이의제기할 수 있어요',
        }),
      ]);
      expect(await ownerSettlementRow(made)).toMatchObject({
        status: 'scheduled',
        hold: null,
        payoutDate: '2026-11-12',
      });

      // 3. 11/5(목) 정산 묶기: 이의제기 기한이 남아서 묶지 않는다
      flow.now = FIRST_PAYOUT_RUN;
      expect(
        await runSettlementBatch(getDb(), { now: flow.now, paymentFeeRate: PAYMENT_FEE_RATE }),
      ).toMatchObject({ status: 'done', payoutDate: '2026-11-05' });
      expect(await settled(tx, made.orderId)).toEqual([]);

      // 4. 손님은 거절 뒤 기한까지 이의제기할 수 있고, 새 옵션 환불 신청 기한은 늘어나지 않는다
      signIn(made.customer.userId, 'customer');
      flow.now = kst('2026-11-06T18:59:00');
      expect(dataOf(await getDisputeStatus(made.reservationId))).toMatchObject({
        state: 'open',
        deadline: kst('2026-11-06T19:00:00').toISOString(),
      });
      expect(
        await requestOptionRefund({ reservationId: made.reservationId, optionIds: ['opt-long'] }),
      ).toMatchObject({ ok: false, error: { code: 'DEADLINE_PASSED' } });
      flow.now = kst('2026-11-06T19:00:00');
      expect(dataOf(await getDisputeStatus(made.reservationId))).toMatchObject({ state: 'closed' });

      // 5. 11/12(목) 정산 묶기: 이의제기 없이 기한이 지나서 묶인다. 거절한 옵션은 정산 기준 금액에 그대로 있다
      flow.now = NEXT_PAYOUT_RUN;
      await runSettlementBatch(getDb(), { now: flow.now, paymentFeeRate: PAYMENT_FEE_RATE });
      expect(await settled(tx, made.orderId)).toEqual([
        { baseAmount: 55_000, payoutAmount: 53_185, payoutDate: '2026-11-12' },
      ]);
    });
  });

  it('거절 뒤 이의제기를 접수하면 결론이 날 때까지 정산하지 않는다', async () => {
    await withRollback(async (tx) => {
      const made = await requested(tx);
      await reject(made);

      flow.now = kst('2026-11-06T10:00:00');
      signIn(made.customer.userId, 'customer');
      dataOf(
        await submitDispute({
          reservationId: made.reservationId,
          type: 'after_start',
          content: '기장 추가는 하지 않았는데 환불을 거절했어요',
        }),
      );
      expect(await ownerSettlementRow(made)).toMatchObject({
        status: 'held',
        hold: { reason: 'dispute', receivedAt: flow.now.toISOString() },
      });
      flow.now = NEXT_PAYOUT_RUN;
      await runSettlementBatch(getDb(), { now: flow.now, paymentFeeRate: PAYMENT_FEE_RATE });
      expect(await settled(tx, made.orderId)).toEqual([]);
    });
  });

  it('이의제기를 먼저 접수한 뒤 거절되면 거절 알림은 이의제기 대신 카카오톡 채널을 안내한다', async () => {
    await withRollback(async (tx) => {
      const made = await requested(tx);
      flow.now = kst('2026-11-03T21:00:00');
      dataOf(
        await submitDispute({
          reservationId: made.reservationId,
          type: 'after_start',
          content: '시술이 약속과 달랐어요',
        }),
      );
      await reject(made);
      expect(flow.pushes).toEqual([
        expect.objectContaining({
          title: '원장님이 옵션 환불 신청을 거절했어요',
          body: '커트 · 11/1(일) 15:00 · 거절한 옵션: 기장 추가. 문의는 투리 카카오톡 채널로 해 주세요',
        }),
      ]);
    });
  });

  it('24시간 안에 답이 없어 넘어가면 운영자가 대신 돌려준다: 손님은 환불받고 원장님은 알림을 받고, 그 주 목요일에 옵션을 뺀 금액으로 정산된다', async () => {
    await withRollback(async (tx) => {
      const made = await escalated(tx);
      const answer = {
        reservationId: made.reservationId,
        requestId: made.requestId,
        refundOptionIds: ['opt-long'],
        reason: '원장님과 통화해 시술하지 않은 것을 확인함',
      };
      expect(dataOf(await answerOptionRefundAsAdmin(answer))).toEqual({
        refundAmount: 10_000,
        refundedOptionNames: ['기장 추가'],
        rejectedOptionNames: [],
      });
      await runAfterTasks();

      // 포트원에 옵션 금액만 부분 취소하고, 손님에게는 환불 알림만 간다
      expect(flow.cancels).toEqual([
        expect.objectContaining({
          paymentId: made.paymentId,
          amount: 10_000,
          currentCancellableAmount: 55_000,
        }),
      ]);
      expect(flow.pushes.map((push) => push.body)).toEqual([
        '하지 않은 옵션 기장 추가 10,000원을 돌려드려요',
      ]);
      // 처리 기록에 결과와 처리 사유가 남는다
      expect(
        await tx
          .select({ action: adminActions.action, memo: adminActions.memo })
          .from(adminActions)
          .where(eq(adminActions.adminId, made.adminId)),
      ).toEqual([
        {
          action: 'option_refund.answer',
          memo: '돌려줌 기장 추가: 원장님과 통화해 시술하지 않은 것을 확인함',
        },
      ]);
      // 두 번 눌러도 다시 환불하지 않는다
      expect(await answerOptionRefundAsAdmin(answer)).toMatchObject({
        ok: false,
        error: { code: 'NOT_OPEN' },
      });
      expect(flow.cancels).toHaveLength(1);
      expect(await ownerAlerts(made, ADMIN_ANSWERED)).toEqual([
        '커트 · 11/1(일) 15:00. 돌려준 옵션(기장 추가)은 정산에서 빠져요',
      ]);

      // 거절한 옵션이 없고 원래 이의제기 기한(11/4 0시)이 지나서 11/5(목)에 바로 묶인다
      flow.now = FIRST_PAYOUT_RUN;
      await runSettlementBatch(getDb(), { now: flow.now, paymentFeeRate: PAYMENT_FEE_RATE });
      expect(await settled(tx, made.orderId)).toEqual([
        { baseAmount: 45_000, payoutAmount: 43_515, payoutDate: '2026-11-05' },
      ]);
    });
  });

  it('운영자가 대신 거절하면 손님에게 운영자가 거절했다고 알리고, 거절한 때부터 영업일 48시간 이의제기를 받은 뒤 정산한다', async () => {
    await withRollback(async (tx) => {
      const made = await escalated(tx);
      dataOf(
        await answerOptionRefundAsAdmin({
          reservationId: made.reservationId,
          requestId: made.requestId,
          refundOptionIds: [],
          rejectReason: REJECT_REASON,
          reason: '샵이 보낸 시술 사진을 확인함',
        }),
      );
      await runAfterTasks();
      expect(flow.cancels).toEqual([]);
      expect(flow.pushes).toEqual([
        expect.objectContaining({
          endpoint: made.endpoint,
          title: '운영자가 옵션 환불 신청을 거절했어요',
          body: '커트 · 11/1(일) 15:00 · 거절한 옵션: 기장 추가. 11/6(금) 21:00까지 이의제기할 수 있어요',
        }),
      ]);
      expect(await ownerAlerts(made, ADMIN_ANSWERED)).toEqual([
        '커트 · 11/1(일) 15:00. 거절한 옵션: 기장 추가',
      ]);

      flow.now = FIRST_PAYOUT_RUN;
      await runSettlementBatch(getDb(), { now: flow.now, paymentFeeRate: PAYMENT_FEE_RATE });
      expect(await settled(tx, made.orderId)).toEqual([]);
      flow.now = NEXT_PAYOUT_RUN;
      await runSettlementBatch(getDb(), { now: flow.now, paymentFeeRate: PAYMENT_FEE_RATE });
      expect(await settled(tx, made.orderId)).toEqual([
        { baseAmount: 55_000, payoutAmount: 53_185, payoutDate: '2026-11-12' },
      ]);
    });
  });

  it('방문 처리 전 신청에 운영자가 방문 완료로 대신 처리하며 같이 돌려주면 환불은 한 번이고, 그 주 목요일에 옵션을 뺀 금액으로 정산된다', async () => {
    await withRollback(async (tx) => {
      const made = await requested(tx, { beforeVisitAt: kst('2026-11-01T16:10:00') });
      const paymentId = await paidWithOption(tx, made.orderId);
      const adminId = await signInAsAdmin(tx);
      flow.now = VISIT_AT;
      expect(
        dataOf(
          await recordVisitAsAdmin({
            reservationId: made.reservationId,
            result: 'visited',
            reason: '원장님이 전화로 요청함',
            skippedOptionIds: ['opt-long'],
          }),
        ),
      ).toMatchObject({
        visitResult: 'visited',
        skippedOptionNames: ['기장 추가'],
        optionRefund: {
          requestId: made.requestId,
          escalated: false,
          refundedOptionNames: ['기장 추가'],
          rejectedOptionNames: [],
        },
      });
      await runAfterTasks();

      expect(flow.cancels).toEqual([expect.objectContaining({ paymentId, amount: 10_000 })]);
      expect(flow.pushes.map((push) => push.body)).toEqual([
        '하지 않은 옵션 기장 추가 10,000원을 돌려드려요',
      ]);
      // 방문 처리와 신청 답이 처리 기록에 하나씩 남는다
      const memos = await tx
        .select({ action: adminActions.action, memo: adminActions.memo })
        .from(adminActions)
        .where(eq(adminActions.adminId, adminId));
      expect(new Map(memos.map((row) => [row.action, row.memo]))).toEqual(
        new Map([
          ['visit.record', 'visited: 원장님이 전화로 요청함'],
          ['option_refund.answer', '돌려줌 기장 추가: 원장님이 전화로 요청함'],
        ]),
      );
      // 원장님에게는 방문 처리 알림 하나만 가고, 이미 답한 신청이라 원장님이 다시 답할 수 없다
      expect(await ownerAlerts(made, ADMIN_ANSWERED)).toEqual([]);
      expect(await ownerAlerts(made, '운영자가 예약을 방문으로 처리했어요')).toEqual([
        '커트 · 11/1(일) 15:00. 하지 않은 옵션(기장 추가)은 정산에서 빠져요',
      ]);
      expect(
        await respondOptionRefund({
          reservationId: made.reservationId,
          requestId: made.requestId,
          refundOptionIds: ['opt-long'],
        }),
      ).toMatchObject({ ok: false, error: { code: 'NOT_PENDING' } });

      flow.now = FIRST_PAYOUT_RUN;
      await runSettlementBatch(getDb(), { now: flow.now, paymentFeeRate: PAYMENT_FEE_RATE });
      expect(await settled(tx, made.orderId)).toEqual([
        { baseAmount: 45_000, payoutAmount: 43_515, payoutDate: '2026-11-05' },
      ]);
    });
  });
});
