// 별점 고친 때·끝날 즈음 모달 띄운 시각(마이그레이션 0031, C-508 #691·#720)을 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// - reservation_ratings.updated_at은 꼭 있고, 처음 남길 때는 남긴 때와 같다(같은 트랜잭션의 now())
// - reservations.rating_prompt_shown_at은 비어 있는 것이 기본이고, 띄운 시각을 남길 수 있다

import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { reservationRatings, reservations } from '@/db/schema';

import { createTestCustomer, createTestReservation, createTestShop } from '../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../tests/db/test-db';

const SHOWN_AT = new Date('2026-12-04T12:00:00+09:00');

describeDb('별점 고친 때·모달 띄운 시각 (실제 DB)', () => {
  afterAll(closeTestDb);

  /** 승인된 샵에 끝난 예약 하나 */
  async function finished(tx: TestTx) {
    const shop = await createTestShop(tx, { status: 'approved' });
    const { customerId } = await createTestCustomer(tx);
    const { reservation } = await createTestReservation(
      tx,
      shop,
      customerId,
      '10:00',
      '11:00',
      'completed',
    );
    return reservation.id;
  }

  it('별점의 고친 때는 꼭 있고, 처음 남길 때는 남긴 때와 같다', async () => {
    await withRollback(async (tx) => {
      const reservationId = await finished(tx);
      const [rating] = await tx
        .insert(reservationRatings)
        .values({ reservationId, score: 4 })
        .returning();
      expect(rating.updatedAt).toBeInstanceOf(Date);
      expect(rating.updatedAt).toEqual(rating.createdAt);
    });
  });

  it('예약의 모달 띄운 시각은 비어 있는 것이 기본이고, 띄운 시각을 남길 수 있다', async () => {
    await withRollback(async (tx) => {
      const reservationId = await finished(tx);
      const read = async () =>
        (
          await tx
            .select({ shownAt: reservations.ratingPromptShownAt })
            .from(reservations)
            .where(eq(reservations.id, reservationId))
        )[0].shownAt;
      expect(await read()).toBeNull();
      await tx
        .update(reservations)
        .set({ ratingPromptShownAt: SHOWN_AT })
        .where(eq(reservations.id, reservationId));
      expect(await read()).toEqual(SHOWN_AT);
    });
  });
});
