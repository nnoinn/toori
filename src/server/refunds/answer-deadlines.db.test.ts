// 점검으로 막힌 시간만큼 답 기한 늦추기 (A-117, OPS-33)를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// 합의 후 취소 요청(expires_at)과 받지 않은 옵션 환불 신청(answer_due_at)을 같이 본다. 계산은 extend.test.ts가 본다.

import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { agreedCancelRequests, optionRefundRequests, orders } from '@/db/schema';
import {
  closeMaintenance,
  insertMaintenance,
  updateMaintenanceEnd,
} from '@/server/maintenance/admin-store';
import { extendByPauses, readPausedPeriods } from '@/server/maintenance/periods';

import {
  createTestCustomer,
  createTestReservation,
  createTestShop,
  createTestUser,
} from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../tests/db/test-db';
import {
  declineAgreedCancelRequest,
  expireDueRequests,
  insertAgreedCancelRequest,
} from './agreed-cancel-store';
import { syncAnswerDeadlines } from './answer-deadlines';
import { insertOptionRefundRequest } from './option-refund-request-store';

const kst = (text: string) => new Date(`2026-12-${text}+09:00`);
const ASKED = kst('19T10:00');
const DUE = kst('20T10:00');
/** 답 기한 앞에 든 두 시간짜리 결제 점검 */
const PAUSE = {
  mode: 'payments_only' as const,
  startsAt: kst('20T02:00'),
  endsAt: kst('20T04:00'),
  message: null,
};

/** 답을 기다리는 합의 후 취소 요청과 옵션 환불 신청 하나씩 */
async function setup(tx: TestTx) {
  const shop = await createTestShop(tx, { status: 'approved' });
  const { customerId } = await createTestCustomer(tx);
  const first = await createTestReservation(tx, shop, customerId, '09:00', '10:00', 'confirmed');
  const second = await createTestReservation(tx, shop, customerId, '11:00', '12:00', 'confirmed');
  await tx
    .update(orders)
    .set({ extraOptions: [{ id: 'opt-long', name: '기장 추가', amount: 5_000 }] })
    .where(eq(orders.id, second.order.id));
  const { requestId } = await insertAgreedCancelRequest(tx, {
    reservationId: first.reservation.id,
    requestedBy: shop.createdBy,
    reason: 'style_mismatch',
    reasonText: null,
    requestedAt: ASKED,
    expiresAt: DUE,
  });
  const applicationId = await insertOptionRefundRequest(tx, {
    reservationId: second.reservation.id,
    optionIds: ['opt-long'],
    requestedAt: ASKED,
    answerDueAt: DUE,
  });
  const deadlines = async () => {
    const [request] = await tx
      .select({ due: agreedCancelRequests.expiresAt })
      .from(agreedCancelRequests)
      .where(eq(agreedCancelRequests.id, requestId));
    const [application] = await tx
      .select({ due: optionRefundRequests.answerDueAt })
      .from(optionRefundRequests)
      .where(eq(optionRefundRequests.id, applicationId));
    return [request.due, application.due];
  };
  return { requestId, deadlines, adminId: await createTestUser(tx) };
}

describeDb('점검으로 막힌 시간만큼 답 기한 늦추기 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('점검을 예약하면 두 기한이 점검 시간만큼 늦어지고, 늘리거나 일찍 끝내거나 취소하면 다시 맞춘다', async () => {
    await withRollback(async (tx) => {
      const { requestId, deadlines, adminId } = await setup(tx);
      await syncAnswerDeadlines(tx);
      expect(await deadlines()).toEqual([DUE, DUE]);

      const now = kst('19T12:00');
      const id = (await insertMaintenance(tx, { ...PAUSE, createdBy: adminId, now }))!;
      await syncAnswerDeadlines(tx);
      expect(await deadlines()).toEqual([kst('20T12:00'), kst('20T12:00')]);
      // 원래 기한이 지났어도 늦춘 기한 전에는 만료로 정리하지 않는다
      const expired = await expireDueRequests(tx, { now: kst('20T11:59'), limit: 200 });
      expect(expired.map((row) => row.requestId)).not.toContain(requestId);

      await updateMaintenanceEnd(tx, { id, endsAt: kst('20T05:00'), now });
      await syncAnswerDeadlines(tx);
      expect(await deadlines()).toEqual([kst('20T13:00'), kst('20T13:00')]);

      // 예정보다 일찍(02:30) 끝내면 막힌 30분만 늦춘다
      await closeMaintenance(tx, { id, endedBy: adminId, now: kst('20T02:30') });
      await syncAnswerDeadlines(tx);
      expect(await deadlines()).toEqual([kst('20T10:30'), kst('20T10:30')]);
    });
  });

  it('이미 답한 요청은 바꾸지 않는다', async () => {
    await withRollback(async (tx) => {
      const { requestId, deadlines, adminId } = await setup(tx);
      await declineAgreedCancelRequest(tx, { requestId, now: kst('19T11:00') });
      await insertMaintenance(tx, { ...PAUSE, createdBy: adminId, now: kst('19T12:00') });
      await syncAnswerDeadlines(tx);
      expect(await deadlines()).toEqual([DUE, kst('20T12:00')]);
    });
  });

  it('막은 시간은 일찍 끝냈으면 끝낸 시각까지이고, 시작 전에 취소한 예약과 이미 끝난 점검은 없다', async () => {
    await withRollback(async (tx) => {
      const adminId = await createTestUser(tx);
      const now = kst('19T12:00');
      const cancelled = (await insertMaintenance(tx, { ...PAUSE, createdBy: adminId, now }))!;
      await closeMaintenance(tx, { id: cancelled, endedBy: adminId, now });
      expect(await readPausedPeriods(tx, ASKED)).toEqual([]);

      const stopped = (await insertMaintenance(tx, { ...PAUSE, createdBy: adminId, now }))!;
      await closeMaintenance(tx, { id: stopped, endedBy: adminId, now: kst('20T03:00') });
      const period = { startsAt: PAUSE.startsAt, endsAt: kst('20T03:00') };
      expect(await readPausedPeriods(tx, ASKED)).toEqual([period]);
      expect(await readPausedPeriods(tx, PAUSE.endsAt)).toEqual([]);

      // 새 요청의 기한은 넣을 때부터 점검을 뺀다
      expect(await extendByPauses(tx, ASKED, DUE)).toEqual(kst('20T11:00'));
    });
  });
});
