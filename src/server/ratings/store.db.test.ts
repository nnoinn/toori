// 이용 만족도 별점(C-508) 저장·조회를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// 기댓값의 근거: docs/stage3-spec.md C-508(예약 하나에 한 번), docs/schema-v1.md reservation_ratings(#616, 별 1~5 check)

import { afterAll, expect, it } from 'vitest';

import { reservationRatings } from '@/db/schema';

import {
  createTestCustomer,
  createTestReservation,
  createTestShop,
} from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, withRollback } from '../../../tests/db/test-db';
import { insertRating, readRatingTarget } from './store';

const at = (hm: string) => new Date(`2026-11-01T${hm}:00+09:00`);

describeDb('별점 저장·조회 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('그 고객의 예약만 읽고(끝나는 시각은 매물의 것), 별점은 예약 하나에 한 줄이며 1~5만 들어간다', async () => {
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

      expect(await insertRating(tx, { reservationId: reservation.id, score: 5 })).toEqual({
        score: 5,
        createdAt: expect.any(Date),
      });
      expect(await insertRating(tx, { reservationId: reservation.id, score: 1 })).toBeNull();
      expect((await read(me.customerId))?.score).toBe(5);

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
});
