// 운영자 고객 상세의 '예약' 칸(A-102, #1023 운-1)을 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.

import { afterAll, expect, it } from 'vitest';

import {
  createManyTestReservations,
  createTestCustomer,
  createTestReservation,
  createTestShop,
} from '../../../../tests/db/fixtures';
import { closeTestDb, describeDb, withRollback } from '../../../../tests/db/test-db';
import { ADMIN_PAGE_SIZE } from '../lookup';
import { selectCustomerReservations } from './reservation-queries';

describeDb('고객 상세의 예약 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('그 고객의 예약만 샵·메뉴·일시·결제액·상태와 함께, 시작이 늦은 것부터 준다. 예약이 없으면 0건이다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const me = await createTestCustomer(tx);
      const other = await createTestCustomer(tx);
      expect(await selectCustomerReservations(tx, me.customerId, 1)).toEqual({
        rows: [],
        total: 0,
        page: 1,
        pageCount: 1,
      });

      const early = await createTestReservation(
        tx,
        shop,
        me.customerId,
        '10:00',
        '11:00',
        'completed',
        { visitResult: 'no_show' },
      );
      const late = await createTestReservation(
        tx,
        shop,
        me.customerId,
        '15:00',
        '16:00',
        'cancelled',
      );
      await createTestReservation(tx, shop, other.customerId, '12:00', '13:00', 'confirmed');

      const result = await selectCustomerReservations(tx, me.customerId, 1);
      expect(result).toMatchObject({ total: 2, page: 1, pageCount: 1 });
      expect(result.rows.map((row) => row.reservationId)).toEqual([
        late.reservation.id,
        early.reservation.id,
      ]);
      expect(result.rows[1]).toEqual({
        reservationId: early.reservation.id,
        code: early.reservation.code,
        status: 'completed',
        visitResult: 'no_show',
        shopName: expect.any(String),
        menuName: early.slot.menuName,
        startAt: early.slot.startAt,
        amount: early.order.amount,
      });
    });
  });

  it('한 쪽에 20건씩 끝까지 볼 수 있다. 시작 시각이 같아도 겹치거나 빠지지 않고, 없는 쪽을 달라고 하면 마지막 쪽이다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const { customerId } = await createTestCustomer(tx);
      const total = ADMIN_PAGE_SIZE + 2;
      const made = await createManyTestReservations(tx, shop, customerId, total);

      const first = await selectCustomerReservations(tx, customerId, 1);
      expect(first).toMatchObject({ total, page: 1, pageCount: 2 });
      expect(first.rows).toHaveLength(ADMIN_PAGE_SIZE);
      const second = await selectCustomerReservations(tx, customerId, 2);
      expect(second.page).toBe(2);
      const newest = made
        .map((row) => row.id)
        .sort()
        .reverse();
      expect([...first.rows, ...second.rows].map((row) => row.reservationId)).toEqual(newest);

      expect(await selectCustomerReservations(tx, customerId, 9)).toEqual(second);
    });
  });
});
