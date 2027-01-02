// 예약자 이름·연락처를 읽는 칸(#1248)을 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// 예약자를 남긴 주문은 그 값을, 비어 있는 옛 주문은 계정의 값을 준다. 이름과 번호가 다른 사람 것으로 섞이지 않는다

import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { customers, orders } from '@/db/schema';

import {
  createTestCustomer,
  createTestReservation,
  createTestShop,
} from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, withRollback } from '../../../tests/db/test-db';
import { orderBookerName, orderBookerPhone } from './booker';

describeDb('예약자 읽기 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('예약자를 남긴 주문은 계정의 값을 바꿔도 그 예약자이고, 비어 있으면 지금 계정의 값이다. 예약자의 번호만 지웠으면 계정의 번호를 대신 주지 않는다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const { customerId } = await createTestCustomer(tx);
      const { order } = await createTestReservation(
        tx,
        shop,
        customerId,
        '10:00',
        '11:00',
        'confirmed',
      );
      const account = (name: string, phone: string | null) =>
        tx.update(customers).set({ name, phone }).where(eq(customers.id, customerId));
      const booker = (bookerName: string, bookerPhone: string | null) =>
        tx.update(orders).set({ bookerName, bookerPhone }).where(eq(orders.id, order.id));
      const read = async () => {
        const [row] = await tx
          .select({ name: orderBookerName, phone: orderBookerPhone })
          .from(orders)
          .innerJoin(customers, eq(customers.id, orders.customerId))
          .where(eq(orders.id, order.id));
        return row;
      };

      await account('김계정', '000-3333-4444');
      expect(await read()).toEqual({ name: '김계정', phone: '000-3333-4444' });
      await account('박계정', null);
      expect(await read()).toEqual({ name: '박계정', phone: null });

      await booker('이예약', '000-1111-2222');
      await account('최계정', '000-5555-6666');
      expect(await read()).toEqual({ name: '이예약', phone: '000-1111-2222' });
      await booker('이예약', null);
      expect(await read()).toEqual({ name: '이예약', phone: null });
    });
  });
});
