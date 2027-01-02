// 예약마다 남기는 예약자 이름·연락처(마이그레이션 0050, #1248)를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// - 주문을 만들 때 적지 않으면 비어 있다(이 칸 전에 만든 주문과 같다)
// - 이름은 빈 글자일 수 없고, 연락처만 있을 수 없다. 이름만 있는 것은 된다(탈퇴 정리에서 연락처를 지운 뒤)
// - 계정의 이름·연락처를 바꿔도 주문에 남긴 예약자는 그대로다

import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { customers, orders } from '@/db/schema';

import { createTestCustomer, createTestReservation, createTestShop } from '../../tests/db/fixtures';
import { closeTestDb, describeDb, violatedConstraint, withRollback } from '../../tests/db/test-db';

describeDb('주문에 남기는 예약자 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('처음에는 비어 있고, 이름은 빈 글자일 수 없고, 연락처만 있을 수 없다. 계정의 값을 바꿔도 그대로다', async () => {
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
      const save = (bookerName: string | null, bookerPhone: string | null) =>
        violatedConstraint(tx, (t) =>
          t.update(orders).set({ bookerName, bookerPhone }).where(eq(orders.id, order.id)),
        );
      const read = async () => {
        const [row] = await tx
          .select({ name: orders.bookerName, phone: orders.bookerPhone })
          .from(orders)
          .where(eq(orders.id, order.id));
        return row;
      };
      expect(await read()).toEqual({ name: null, phone: null });

      for (const blank of ['', '   ']) {
        expect(await save(blank, '000-0000-0000')).toBe('orders_booker_name_check');
      }
      expect(await save(null, '000-0000-0000')).toBe('orders_booker_check');
      expect(await read()).toEqual({ name: null, phone: null });

      // 다 비우기, 이름만(탈퇴 정리 뒤), 둘 다는 된다
      for (const [name, phone] of [
        ['탈퇴한 회원', null],
        [null, null],
        ['김예약', '000-1111-2222'],
      ] as const) {
        expect(await save(name, phone), `${name} ${phone}`).toBeUndefined();
        expect(await read()).toEqual({ name, phone });
      }

      await tx
        .update(customers)
        .set({ name: '박계정', phone: '000-3333-4444' })
        .where(eq(customers.id, customerId));
      expect(await read()).toEqual({ name: '김예약', phone: '000-1111-2222' });
    });
  });
});
