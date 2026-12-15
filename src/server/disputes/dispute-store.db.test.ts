// 이의제기 접수의 DB 읽기·저장을 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다 (#299, W19 ①).

import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { disputes } from '@/db/schema';

import {
  createTestCustomer,
  createTestOptionRefundRequest,
  createTestReservation,
  createTestShop,
} from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, withRollback } from '../../../tests/db/test-db';
import { insertDispute, readDisputeTarget } from './dispute-store';

type Db = Parameters<typeof readDisputeTarget>[0];

describeDb('이의제기 접수 저장 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('내 예약의 시작·방문 처리·취소 값을 읽고, 남의 예약은 null', async () => {
    await withRollback(async (tx) => {
      const db = tx as unknown as Db;
      const shop = await createTestShop(tx, { status: 'approved' });
      const me = await createTestCustomer(tx);
      const other = await createTestCustomer(tx);
      const recordedAt = new Date('2026-11-01T10:30:00+09:00');
      const { reservation, slot } = await createTestReservation(
        tx,
        shop,
        me.customerId,
        '09:00',
        '10:00',
        'completed',
        { visitResult: 'no_show', visitRecordedAt: recordedAt },
      );

      for (const lock of [false, true]) {
        expect(
          await readDisputeTarget(db, {
            reservationId: reservation.id,
            customerId: me.customerId,
            lock,
          }),
        ).toEqual({
          status: 'completed',
          startAt: slot.startAt,
          visitResult: 'no_show',
          visitRecordedAt: recordedAt,
          cancelledAt: null,
          optionRejectedAt: null,
          voidedAt: null,
          dispute: null,
        });
      }
      expect(
        await readDisputeTarget(db, {
          reservationId: reservation.id,
          customerId: other.customerId,
        }),
      ).toBeNull();
    });
  });

  it('옵션 환불 신청에서 옵션이 거절된 시각(여럿이면 가장 늦은 것)만 읽는다(S-111 ③)', async () => {
    await withRollback(async (tx) => {
      const db = tx as unknown as Db;
      const shop = await createTestShop(tx, { status: 'approved' });
      const { customerId } = await createTestCustomer(tx);
      const at = (hour: string) => new Date(`2026-11-01T${hour}:00+09:00`);
      const make = async (start: string, end: string) =>
        (
          await createTestReservation(tx, shop, customerId, start, end, 'completed', {
            visitResult: 'visited',
            visitRecordedAt: at('14:00'),
          })
        ).reservation.id;
      const answer = (id: string, result: 'refunded' | 'rejected', hour: string) =>
        createTestOptionRefundRequest(tx, id, {
          requestedAt: at('14:30'),
          answered: { at: at(hour), result },
        });
      const rejectedAt = async (reservationId: string) =>
        (await readDisputeTarget(db, { reservationId, customerId }))?.optionRejectedAt;

      // 두 번 거절하고 나중에 다른 옵션을 돌려줬다: 늦은 거절 시각
      const twice = await make('09:00', '10:00');
      await answer(twice, 'rejected', '15:00');
      await answer(twice, 'rejected', '17:00');
      await answer(twice, 'refunded', '18:00');
      // 돌려주기만 했거나 아직 답하지 않았으면 없다
      const refunded = await make('10:00', '11:00');
      await answer(refunded, 'refunded', '15:00');
      const waiting = await make('11:00', '12:00');
      await createTestOptionRefundRequest(tx, waiting, { requestedAt: at('14:30') });

      expect(await rejectedAt(twice)).toEqual(at('17:00'));
      expect(await rejectedAt(refunded)).toBeNull();
      expect(await rejectedAt(waiting)).toBeNull();
    });
  });

  it('확인 중(open)·앱 접수로 저장하고, 다시 읽으면 접수한 이의제기가 붙어 있다', async () => {
    await withRollback(async (tx) => {
      const db = tx as unknown as Db;
      const shop = await createTestShop(tx, { status: 'approved' });
      const me = await createTestCustomer(tx);
      const { reservation } = await createTestReservation(
        tx,
        shop,
        me.customerId,
        '11:00',
        '12:00',
        'cancelled',
        { cancelledAt: new Date('2026-10-31T09:00:00+09:00'), cancelActor: 'customer' },
      );

      const saved = await insertDispute(db, {
        reservationId: reservation.id,
        type: 'refund_exception',
        content: '취소했는데 환불 금액이 안내와 달라요',
        receivedAt: new Date('2026-11-01T10:00:00+09:00'),
      });
      const [row] = await tx.select().from(disputes).where(eq(disputes.id, saved.id));
      expect(row).toMatchObject({
        reservationId: reservation.id,
        type: 'refund_exception',
        content: '취소했는데 환불 금액이 안내와 달라요',
        status: 'open',
        channel: 'app',
        receivedAt: new Date('2026-11-01T10:00:00+09:00'),
        registeredBy: null,
        outcome: null,
        result: null,
        handledBy: null,
        handledAt: null,
      });
      expect(row.createdAt).toEqual(saved.createdAt);

      const target = await readDisputeTarget(db, {
        reservationId: reservation.id,
        customerId: me.customerId,
      });
      expect(target).toMatchObject({
        status: 'cancelled',
        cancelledAt: new Date('2026-10-31T09:00:00+09:00'),
        dispute: {
          id: saved.id,
          type: 'refund_exception',
          status: 'open',
          createdAt: saved.createdAt,
        },
      });
    });
  });
});
