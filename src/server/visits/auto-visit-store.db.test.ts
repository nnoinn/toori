// 방문 처리를 하지 않은 예약의 처리 알림 고르기·자동 처리 고르기·자동 처리 저장 (S-405 ②, #829)을 실제 DB(TEST_DATABASE_URL이 있을 때만)로 본다.
// 고르기는 다른 테스트 데이터와 섞일 수 있어서 넉넉히 읽고 이 테스트의 예약만 본다.

import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';

import { agreedCancelRequests, notifications, refunds, reservations, slots } from '@/db/schema';

import {
  createTestCustomer,
  createTestReservation,
  createTestShop,
  createTestUser,
  designerNamed,
} from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../tests/db/test-db';
import { visitPromptDedupeKey } from './auto-visit-rules';
import { autoRecordVisitInTx, readDueAutoVisits, readDueVisitPrompts } from './auto-visit-store';
import { recordVisitInTx } from './visit-store';

// 매물은 한국 시간 11/1 10:00~11:00(fixtures의 testSlot 날짜). 자동 처리 시각은 시작 24시간 뒤 11/2 10:00
const START = new Date('2026-11-01T10:00:00+09:00');
const END = new Date('2026-11-01T11:00:00+09:00');
const AUTO_AT = new Date('2026-11-02T10:00:00+09:00');
const before = (date: Date) => new Date(date.getTime() - 1);

/** 승인 샵의 디자이너 민지 매물에 든 예약됨 예약 한 건(10:00~11:00) */
async function confirmedReservation(tx: TestTx) {
  const opened = await createTestShop(tx, { status: 'approved' });
  const shop = { ...opened, ...(await designerNamed(tx, opened.shopId, '민지')) };
  const { customerId } = await createTestCustomer(tx);
  const made = await createTestReservation(tx, shop, customerId, '10:00', '11:00', 'confirmed');
  return { shop, made, reservationId: made.reservation.id };
}

async function reservationOf(tx: TestTx, reservationId: string) {
  const [row] = await tx.select().from(reservations).where(eq(reservations.id, reservationId));
  const [slot] = await tx.select().from(slots).where(eq(slots.id, row.slotId));
  return { reservation: row, slot };
}

/** 손님 답을 기다리는 합의 후 취소 요청 */
async function requestAgreedCancel(tx: TestTx, reservationId: string, requestedBy: string) {
  await tx.insert(agreedCancelRequests).values({
    reservationId,
    requestedBy,
    reason: 'style_mismatch',
    status: 'requested',
    requestedAt: END,
    expiresAt: new Date(END.getTime() + 24 * 60 * 60 * 1000),
  });
}

const promptIds = async (tx: TestTx, now: Date) =>
  (await readDueVisitPrompts(tx, { now, limit: 1000 })).map((row) => row.reservationId);

const autoIds = (tx: TestTx, now: Date) => readDueAutoVisits(tx, { now, limit: 1000 });

describeDb('방문 처리를 하지 않은 예약 (실제 DB, #829)', () => {
  afterAll(closeTestDb);

  describe('readDueVisitPrompts', () => {
    it('서비스가 끝난 때부터 자동 처리 시각 전까지 고르고, 샵·디자이너·서비스·시작 시각을 준다', async () => {
      await withRollback(async (tx) => {
        const { shop, reservationId } = await confirmedReservation(tx);
        expect(await promptIds(tx, before(END))).not.toContain(reservationId);
        const due = await readDueVisitPrompts(tx, { now: END, limit: 1000 });
        expect(due.find((row) => row.reservationId === reservationId)).toEqual({
          reservationId,
          shopId: shop.shopId,
          designerId: shop.designerId,
          menuName: expect.any(String),
          startAt: START,
        });
        expect(await promptIds(tx, before(AUTO_AT))).toContain(reservationId);
        // 자동 처리 시각이 지났으면(작업이 멈췄다 돌아와도) 보내지 않는다
        expect(await promptIds(tx, AUTO_AT)).not.toContain(reservationId);
      });
    });

    it('디자이너만 받고 원장님에게 보내지 못했으면 다시 고른다(S-415)', async () => {
      await withRollback(async (tx) => {
        const { reservationId } = await confirmedReservation(tx);
        await tx.insert(notifications).values({
          userId: await createTestUser(tx),
          accountType: 'owner',
          event: 'reservation.visit_prompt',
          channel: 'web_push',
          dedupeKey: visitPromptDedupeKey(reservationId),
          payload: { title: '방문 처리해 주세요', body: '', url: '/' },
          status: 'no_device',
        });
        expect(await promptIds(tx, END)).toContain(reservationId);
      });
    });

    it('이미 보냈거나, 방문 처리했거나, 합의 후 취소 요청이 답을 기다리면 고르지 않는다', async () => {
      await withRollback(async (tx) => {
        const sent = await confirmedReservation(tx);
        await tx.insert(notifications).values({
          userId: sent.shop.createdBy,
          accountType: 'owner',
          event: 'reservation.visit_prompt',
          channel: 'web_push',
          dedupeKey: visitPromptDedupeKey(sent.reservationId),
          payload: { title: '방문 처리해 주세요', body: '', url: '/' },
          status: 'no_device',
        });
        const recorded = await confirmedReservation(tx);
        await recordVisitInTx(tx, {
          shopId: recorded.shop.shopId,
          reservationId: recorded.reservationId,
          result: 'no_show',
          recordedBy: recorded.shop.createdBy,
          now: END,
        });
        const agreed = await confirmedReservation(tx);
        await requestAgreedCancel(tx, agreed.reservationId, agreed.shop.createdBy);
        const open = await confirmedReservation(tx);

        const ids = await promptIds(tx, END);
        expect(ids).toContain(open.reservationId);
        expect(ids).not.toContain(sent.reservationId);
        expect(ids).not.toContain(recorded.reservationId);
        expect(ids).not.toContain(agreed.reservationId);
      });
    });
  });

  describe('readDueAutoVisits', () => {
    it('시작 24시간 뒤(같은 시각 포함)부터 고른다', async () => {
      await withRollback(async (tx) => {
        const { reservationId } = await confirmedReservation(tx);
        expect(await autoIds(tx, before(AUTO_AT))).not.toContain(reservationId);
        expect(await autoIds(tx, AUTO_AT)).toContain(reservationId);
      });
    });

    it('점검으로 처리할 수 없던 시간만큼 늦게 고르고 처리한다(A-117, OPS-33)', async () => {
      // 처리 알림은 늦춘 자동 처리 시각 전까지 고른다
      await withRollback(async (tx) => {
        const { reservationId } = await confirmedReservation(tx);
        const hour = 60 * 60 * 1000;
        const periods = [
          {
            startsAt: new Date(AUTO_AT.getTime() - 5 * hour),
            endsAt: new Date(AUTO_AT.getTime() - 3 * hour),
          },
        ];
        const due = new Date(AUTO_AT.getTime() + 2 * hour);
        const early = new Date(due.getTime() - 1);
        const ids = (now: Date) => readDueAutoVisits(tx, { now, limit: 1000, periods });
        const prompts = async (now: Date) =>
          (await readDueVisitPrompts(tx, { now, limit: 1000, periods })).map(
            (row) => row.reservationId,
          );
        expect(await prompts(early)).toContain(reservationId);
        expect(await prompts(due)).not.toContain(reservationId);
        expect(await ids(early)).not.toContain(reservationId);
        expect(await autoRecordVisitInTx(tx, { reservationId, now: early, periods })).toBe(
          'skipped',
        );
        expect(await ids(due)).toContain(reservationId);
        expect(await autoRecordVisitInTx(tx, { reservationId, now: due, periods })).toBe(
          'recorded',
        );
      });
    });

    it('합의 후 취소 요청이 답을 기다리거나 취소 환불이 진행 중이거나 이미 처리했으면 고르지 않는다', async () => {
      await withRollback(async (tx) => {
        const agreed = await confirmedReservation(tx);
        await requestAgreedCancel(tx, agreed.reservationId, agreed.shop.createdBy);
        const refunding = await confirmedReservation(tx);
        await tx.insert(refunds).values({
          orderId: refunding.made.order.id,
          reservationId: refunding.reservationId,
          reason: 'customer_cancel',
          status: 'requested',
          penaltyRate: 30,
          refundAmount: 7000,
          penaltyAmount: 3000,
        });
        const recorded = await confirmedReservation(tx);
        await recordVisitInTx(tx, {
          shopId: recorded.shop.shopId,
          reservationId: recorded.reservationId,
          result: 'visited',
          recordedBy: recorded.shop.createdBy,
          now: END,
        });
        const open = await confirmedReservation(tx);

        const ids = await autoIds(tx, AUTO_AT);
        expect(ids).toContain(open.reservationId);
        expect(ids).not.toContain(agreed.reservationId);
        expect(ids).not.toContain(refunding.reservationId);
        expect(ids).not.toContain(recorded.reservationId);
      });
    });
  });

  describe('autoRecordVisitInTx', () => {
    it('방문 완료로 처리하고 처리한 사람은 비운다(처리 시각은 지금). 매물은 완료, 옵션 환불은 없다', async () => {
      await withRollback(async (tx) => {
        const { reservationId } = await confirmedReservation(tx);
        expect(await autoRecordVisitInTx(tx, { reservationId, now: AUTO_AT })).toBe('recorded');
        const { reservation, slot } = await reservationOf(tx, reservationId);
        expect(reservation).toMatchObject({
          status: 'completed',
          visitResult: 'visited',
          visitRecordedAt: AUTO_AT,
          visitRecordedBy: null,
          skippedOptionIds: [],
          skippedOptionsAmount: 0,
        });
        expect(slot.status).toBe('completed');
        expect(
          await tx.select().from(refunds).where(eq(refunds.reservationId, reservationId)),
        ).toEqual([]);
        // 두 번째는 이미 처리해서 건너뛴다
        expect(await autoRecordVisitInTx(tx, { reservationId, now: AUTO_AT })).toBe('skipped');
      });
    });

    it('자동 처리 시각 전이거나, 원장님이 먼저 처리했으면 건너뛰고 바꾸지 않는다', async () => {
      await withRollback(async (tx) => {
        const early = await confirmedReservation(tx);
        expect(
          await autoRecordVisitInTx(tx, {
            reservationId: early.reservationId,
            now: before(AUTO_AT),
          }),
        ).toBe('skipped');
        expect((await reservationOf(tx, early.reservationId)).reservation).toMatchObject({
          status: 'confirmed',
          visitResult: null,
        });

        const owner = await confirmedReservation(tx);
        await recordVisitInTx(tx, {
          shopId: owner.shop.shopId,
          reservationId: owner.reservationId,
          result: 'no_show',
          recordedBy: owner.shop.createdBy,
          now: END,
        });
        expect(
          await autoRecordVisitInTx(tx, { reservationId: owner.reservationId, now: AUTO_AT }),
        ).toBe('skipped');
        expect((await reservationOf(tx, owner.reservationId)).reservation).toMatchObject({
          visitResult: 'no_show',
          visitRecordedAt: END,
          visitRecordedBy: owner.shop.createdBy,
        });
      });
    });

    it('합의 후 취소 요청이 답을 기다리거나 취소 환불이 진행 중이면 건너뛰고 바꾸지 않는다', async () => {
      await withRollback(async (tx) => {
        const agreed = await confirmedReservation(tx);
        await requestAgreedCancel(tx, agreed.reservationId, agreed.shop.createdBy);
        expect(
          await autoRecordVisitInTx(tx, { reservationId: agreed.reservationId, now: AUTO_AT }),
        ).toBe('skipped');

        const refunding = await confirmedReservation(tx);
        await tx.insert(refunds).values({
          orderId: refunding.made.order.id,
          reservationId: refunding.reservationId,
          reason: 'customer_cancel',
          status: 'requested',
          penaltyRate: 30,
          refundAmount: 7000,
          penaltyAmount: 3000,
        });
        expect(
          await autoRecordVisitInTx(tx, { reservationId: refunding.reservationId, now: AUTO_AT }),
        ).toBe('skipped');

        for (const { reservationId } of [agreed, refunding]) {
          expect((await reservationOf(tx, reservationId)).reservation).toMatchObject({
            status: 'confirmed',
            visitResult: null,
            visitRecordedBy: null,
          });
        }
      });
    });
  });
});
