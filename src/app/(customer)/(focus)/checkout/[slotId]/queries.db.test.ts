// 예약 확인 화면이 이 매물의 내 예약을 찾는지 실제 DB로 본다(#1012 37·40번).
// TEST_DATABASE_URL이 있을 때만 돈다(PR 자동 검사). docs/tech-guide.md 3-4 "DB 테스트"

import { afterAll, expect, it } from 'vitest';

import {
  createTestCustomer,
  createTestReservation,
  createTestShop,
} from '../../../../../../tests/db/fixtures';
import { closeTestDb, describeDb, withRollback } from '../../../../../../tests/db/test-db';
import { selectMyReservationIdForSlot } from './queries';

afterAll(closeTestDb);

describeDb('예약 확인: 이 매물의 내 예약 (#1012 37·40번)', () => {
  it('이 매물을 내가 예약했으면 그 예약을 찾고, 다른 손님의 예약이나 내가 예약하지 않은 매물은 찾지 않는다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const me = await createTestCustomer(tx);
      const other = await createTestCustomer(tx);
      const mine = await createTestReservation(
        tx,
        shop,
        me.customerId,
        '09:00',
        '10:00',
        'confirmed',
      );
      const others = await createTestReservation(
        tx,
        shop,
        other.customerId,
        '11:00',
        '12:00',
        'confirmed',
      );

      const find = (slotId: string, customerId: string) =>
        selectMyReservationIdForSlot(tx, { slotId, customerId });
      expect(await find(mine.slot.id, me.customerId)).toBe(mine.reservation.id);
      // 다른 손님이 예약한 매물을 내 계정으로 열면 없다(남의 예약 id를 주지 않는다)
      expect(await find(others.slot.id, me.customerId)).toBeNull();
      expect(await find(mine.slot.id, other.customerId)).toBeNull();
    });
  });
});
