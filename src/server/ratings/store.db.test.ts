// 이용 만족도 별점(C-508) 저장·조회를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// 기댓값의 근거: docs/stage3-spec.md C-508(예약 하나에 한 줄, 12/2 '7일 안에는 고칠 수 있다'), docs/schema-v1.md reservation_ratings(#616, 별 1~5 check)

import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { reservationRatings, reservations } from '@/db/schema';

import {
  createTestCustomer,
  createTestReservation,
  createTestShop,
} from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, withRollback } from '../../../tests/db/test-db';
import {
  markRatingPromptShownAt,
  readRatingTarget,
  selectRatingPrompt,
  upsertRating,
} from './store';

const at = (hm: string) => new Date(`2026-11-01T${hm}:00+09:00`);

describeDb('별점 저장·조회 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('그 고객의 예약만 읽고(끝나는 시각은 매물의 것), 별점은 예약 하나에 한 줄이며 다시 남기면 점수만 고치고, 1~5만 들어간다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const me = await createTestCustomer(tx);
      const other = await createTestCustomer(tx);
      const { reservation } = await createTestReservation(
        tx,
        shop,
        me.customerId,
        '10:00',
        '11:30',
        'completed',
        { visitResult: 'visited' },
      );
      const read = (customerId: string) =>
        readRatingTarget(tx, { reservationId: reservation.id, customerId });

      expect(await read(me.customerId)).toEqual({
        status: 'completed',
        visitResult: 'visited',
        voidedAt: null,
        endAt: at('11:30'),
        score: null,
      });
      // 남의 예약은 읽지 않는다
      expect(await read(other.customerId)).toBeNull();

      const first = await upsertRating(tx, { reservationId: reservation.id, score: 5 });
      expect(first).toEqual({ score: 5, createdAt: expect.any(Date) });
      // 다시 남기면 같은 줄의 점수만 바뀌고 처음 남긴 때는 그대로다
      expect(await upsertRating(tx, { reservationId: reservation.id, score: 1 })).toEqual({
        score: 1,
        createdAt: first.createdAt,
      });
      expect((await read(me.customerId))?.score).toBe(1);
      expect(
        await tx
          .select({ score: reservationRatings.score })
          .from(reservationRatings)
          .where(eq(reservationRatings.reservationId, reservation.id)),
      ).toEqual([{ score: 1 }]);

      // DB도 1~5만 받는다
      const second = await createTestReservation(
        tx,
        shop,
        me.customerId,
        '12:00',
        '13:00',
        'completed',
      );
      await expect(
        tx.transaction(async (inner) => {
          await inner
            .insert(reservationRatings)
            .values({ reservationId: second.reservation.id, score: 6 });
        }),
      ).rejects.toMatchObject({ cause: { constraint_name: 'reservation_ratings_score_check' } });
    });
  });

  it('끝날 즈음 모달: 끝났고 24시간 안이며 별점·취소·무효·노쇼·띄운 기록이 없는 내 예약 중 가장 최근에 끝난 것만 주고, 띄운 시각은 한 번만 남는다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const otherShop = await createTestShop(tx, { status: 'approved' });
      const me = await createTestCustomer(tx);
      const other = await createTestCustomer(tx);
      const book = (
        target: typeof shop,
        customerId: string,
        start: string,
        end: string,
        status: 'confirmed' | 'completed' | 'cancelled',
        extra: Record<string, unknown> = {},
      ) => createTestReservation(tx, target, customerId, start, end, status, extra);
      const older = await book(shop, me.customerId, '09:00', '10:00', 'completed', {
        visitResult: 'visited',
      });
      const newer = await book(shop, me.customerId, '10:30', '11:30', 'confirmed');
      await book(shop, me.customerId, '08:00', '08:30', 'completed', { visitResult: 'no_show' });
      await book(shop, me.customerId, '11:30', '12:00', 'cancelled', {
        cancelActor: 'customer',
        cancelledAt: at('09:00'),
      });
      await book(shop, me.customerId, '13:30', '14:00', 'confirmed');
      await book(otherShop, other.customerId, '11:00', '12:00', 'confirmed');
      const prompt = (now: Date) =>
        selectRatingPrompt(tx, { customerId: me.customerId, now, windowHours: 24 });
      const mark = (reservationId: string, customerId: string, now: Date) =>
        markRatingPromptShownAt(tx, { reservationId, customerId, now });

      expect(await prompt(at('12:30'))).toEqual({
        reservationId: newer.reservation.id,
        shopName: expect.any(String),
        menuName: expect.any(String),
        endAt: at('11:30'),
      });
      // 띄운 시각은 한 번만 남고(두 번째는 그대로), 남의 예약에는 남기지 않는다
      expect(await mark(newer.reservation.id, me.customerId, at('12:30'))).toBe(true);
      expect(await mark(newer.reservation.id, me.customerId, at('12:40'))).toBe(true);
      expect(await mark(older.reservation.id, other.customerId, at('12:40'))).toBe(false);
      const shownAt = async (reservationId: string) =>
        (
          await tx
            .select({ shownAt: reservations.ratingPromptShownAt })
            .from(reservations)
            .where(eq(reservations.id, reservationId))
        )[0].shownAt;
      expect(await shownAt(newer.reservation.id)).toEqual(at('12:30'));
      expect(await shownAt(older.reservation.id)).toBeNull();

      // 띄운 예약은 다시 주지 않아서 그다음 것을, 끝난 지 24시간이 지나면 주지 않는다
      expect((await prompt(at('12:30')))?.reservationId).toBe(older.reservation.id);
      // 다음 날 14:30에는 남은 예약(older, 13:30~14:00 예약)이 모두 끝난 지 24시간이 넘어서 주지 않는다
      expect(await prompt(new Date('2026-11-02T14:30:00+09:00'))).toBeNull();
      // 별점을 남긴 예약도 주지 않는다
      await upsertRating(tx, { reservationId: older.reservation.id, score: 5 });
      expect(await prompt(at('12:30'))).toBeNull();
    });
  });
});
