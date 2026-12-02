// 별점을 물을 예약 고르기(C-508)를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// 기댓값의 근거: docs/stage3-spec.md C-508(끝나는 시각이 지나면 묻는다, 취소는 묻지 않는다), #691(끝난 뒤 24시간 안에만,
// 무효·노쇼·이미 남김·이미 물음·탈퇴한 고객은 빼요)

import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { customers, notifications, reservationRatings } from '@/db/schema';

import {
  createTestCustomer,
  createTestReservation,
  createTestShop,
} from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, withRollback } from '../../../tests/db/test-db';
import { ratingPromptDedupeKey, readDueRatingPrompts } from './rating-prompt-store';

const at = (hm: string) => new Date(`2026-11-01T${hm}:00+09:00`);
const HOUR_MS = 60 * 60 * 1000;

describeDb('별점 물을 예약 고르기 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('끝난 지 24시간 안이고 취소·무효·노쇼가 아니며 아직 별점도 물음도 없는 예약만, 끝난 순서로 고른다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved', name: '별점 테스트 헤어' });
      const me = await createTestCustomer(tx);
      const gone = await createTestCustomer(tx);
      await tx
        .update(customers)
        .set({ withdrawnAt: at('08:00') })
        .where(eq(customers.id, gone.customerId));
      const book = (
        start: string,
        end: string,
        status: 'confirmed' | 'completed' | 'cancelled',
        extra = {},
        customerId = me.customerId,
      ) => createTestReservation(tx, shop, customerId, start, end, status, extra);

      const visited = await book('09:00', '10:00', 'completed', { visitResult: 'visited' });
      const notMarked = await book('10:00', '11:00', 'confirmed'); // 방문 처리 전이어도 묻는다
      const notEnded = await book('11:00', '12:30', 'confirmed'); // 아직 안 끝남
      const cancelled = await book('08:00', '09:00', 'cancelled');
      const voided = await book('07:00', '08:00', 'completed', {
        visitResult: 'visited',
        voidedAt: at('11:00'),
      });
      const noShow = await book('06:00', '07:00', 'completed', { visitResult: 'no_show' });
      const rated = await book('05:00', '06:00', 'completed', { visitResult: 'visited' });
      const asked = await book('04:00', '05:00', 'completed', { visitResult: 'visited' });
      const withdrawn = await book(
        '03:00',
        '04:00',
        'completed',
        { visitResult: 'visited' },
        gone.customerId,
      );
      await tx.insert(reservationRatings).values({ reservationId: rated.reservation.id, score: 5 });
      await tx.insert(notifications).values({
        userId: me.userId,
        accountType: 'customer',
        event: 'reservation.rating_prompt',
        channel: 'web_push',
        dedupeKey: ratingPromptDedupeKey(asked.reservation.id),
        payload: { title: '물음', body: '', url: '/' },
        status: 'no_device',
      });

      const mine = async (now: Date) =>
        (await readDueRatingPrompts(tx, { now, limit: 500 }))
          .filter((row) => row.shopName === '별점 테스트 헤어')
          .map((row) => row.reservationId);

      // 12:00: 10:00·11:00에 끝난 예약만(끝난 순서). 12:30에 끝나는 예약은 아직, 나머지는 빠진다
      expect(await mine(at('12:00'))).toEqual([visited.reservation.id, notMarked.reservation.id]);
      const [row] = await readDueRatingPrompts(tx, { now: at('12:00'), limit: 500 }).then((rows) =>
        rows.filter((item) => item.reservationId === visited.reservation.id),
      );
      expect(row).toEqual({
        reservationId: visited.reservation.id,
        customerUserId: me.userId,
        shopName: '별점 테스트 헤어',
      });
      // 끝나는 시각이 되면 고른다(12:30)
      expect(await mine(at('12:30'))).toContain(notEnded.reservation.id);
      // 끝난 지 24시간이 지나면 고르지 않는다: 10:00에 끝난 예약은 다음 날 10:00부터 빠진다
      const nextDay = new Date(at('10:00').getTime() + 24 * HOUR_MS);
      expect(await mine(new Date(nextDay.getTime() - 1))).toContain(visited.reservation.id);
      expect(await mine(nextDay)).not.toContain(visited.reservation.id);

      for (const skipped of [cancelled, voided, noShow, rated, asked, withdrawn]) {
        expect(await mine(at('12:30'))).not.toContain(skipped.reservation.id);
      }
    });
  });
});
