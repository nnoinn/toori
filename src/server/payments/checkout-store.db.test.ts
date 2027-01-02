// 예약·결제 DB 읽기(readCheckoutSlot, readCustomerContact)를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.

import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { customers, slots } from '@/db/schema';

import { createTestCustomer, createTestShop, testSlot } from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, withRollback } from '../../../tests/db/test-db';
import { readCheckoutSlot, readCustomerContact } from './checkout-store';

describeDb('예약·결제 DB 읽기 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('승인된 샵의 매물은 샵 이름·판매가·홀딩 칸까지 읽는다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const [slot] = await tx
        .insert(slots)
        .values(testSlot(shop, '10:00', '11:00'))
        .returning();
      expect(await readCheckoutSlot(slot.id, tx)).toEqual({
        slotId: slot.id,
        shopId: shop.shopId,
        shopName: '테스트 미용실',
        menuName: '커트',
        status: 'published',
        publishAt: slot.publishAt,
        startAt: slot.startAt,
        salePrice: 14000,
        extraOptions: [],
        newCustomerOnly: false,
        holdCustomerId: null,
        holdExpiresAt: null,
      });
    });
  });

  it('매물에 복사된 추가 요금 옵션 줄(S-111)을 적힌 순서·묶음 그대로 읽는다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const extraOptions = [
        { id: 'opt-long', name: '기장 추가', amount: 5_000, group: '기장' },
        { id: 'opt-clinic', name: '클리닉', amount: 3_000 },
      ];
      const [slot] = await tx
        .insert(slots)
        .values({ ...testSlot(shop, '10:00', '11:00'), extraOptions })
        .returning();
      expect(await readCheckoutSlot(slot.id, tx)).toMatchObject({ slotId: slot.id, extraOptions });
    });
  });

  it('승인 대기·반려 샵의 매물과 없는 매물은 null', async () => {
    await withRollback(async (tx) => {
      for (const status of ['pending', 'rejected'] as const) {
        const shop = await createTestShop(tx, { status });
        const [slot] = await tx
          .insert(slots)
          .values(testSlot(shop, '10:00', '11:00'))
          .returning();
        expect(await readCheckoutSlot(slot.id, tx)).toBeNull();
      }
      expect(await readCheckoutSlot(crypto.randomUUID(), tx)).toBeNull();
    });
  });

  it('계정의 이름과 연락처를 읽는다. 연락처가 없으면 null이고, 없는 계정도 null', async () => {
    await withRollback(async (tx) => {
      const { customerId } = await createTestCustomer(tx);
      expect(await readCustomerContact(customerId, tx)).toEqual({
        name: '테스트 고객',
        phone: null,
      });
      await tx
        .update(customers)
        .set({ name: '김계정', phone: '010-0000-0000' })
        .where(eq(customers.id, customerId));
      expect(await readCustomerContact(customerId, tx)).toEqual({
        name: '김계정',
        phone: '010-0000-0000',
      });
      expect(await readCustomerContact(crypto.randomUUID(), tx)).toBeNull();
    });
  });
});
