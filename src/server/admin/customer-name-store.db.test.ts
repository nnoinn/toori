// 운영자의 고객 이름 고치기 저장 (#1248, OPS-63). 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.

import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { adminActions, customers } from '@/db/schema';

import { createTestCustomer, createTestUser } from '../../../tests/db/fixtures';
import {
  closeTestDb,
  describeDb,
  type TestTx,
  violatedConstraint,
  withRollback,
} from '../../../tests/db/test-db';
import { saveCustomerName } from './customer-name-store';

/** createTestCustomer가 넣는 이름 */
const BEFORE = '테스트 고객';
const REASON = '개명했다고 문의로 요청함';

const nameOf = async (tx: TestTx, customerId: string) =>
  (await tx.select().from(customers).where(eq(customers.id, customerId)))[0].name;
const logsOf = (tx: TestTx, customerId: string) =>
  tx
    .select({
      adminId: adminActions.adminId,
      action: adminActions.action,
      targetType: adminActions.targetType,
      memo: adminActions.memo,
    })
    .from(adminActions)
    .where(eq(adminActions.targetId, customerId));

describeDb('운영자의 고객 이름 고치기 저장 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('그 손님의 이름만 고치고, 누가 왜 고쳤는지 사유만 처리 기록에 남긴다', async () => {
    await withRollback(async (tx) => {
      const adminId = await createTestUser(tx);
      const { customerId } = await createTestCustomer(tx);
      const other = await createTestCustomer(tx);

      const input = { adminId, customerId, seenName: BEFORE, name: '김두리', reason: REASON };
      expect(await saveCustomerName(tx, input)).toBe('saved');

      expect(await nameOf(tx, customerId)).toBe('김두리');
      expect(await nameOf(tx, other.customerId)).toBe(BEFORE);
      expect(await logsOf(tx, customerId)).toEqual([
        { adminId, action: 'customer.name_update', targetType: 'customer', memo: REASON },
      ]);
    });
  });

  it('화면을 연 뒤에 이름이 바뀌었으면 덮어쓰지 않고, 기록도 남기지 않는다', async () => {
    await withRollback(async (tx) => {
      const adminId = await createTestUser(tx);
      const { customerId } = await createTestCustomer(tx);
      const input = { adminId, customerId, seenName: BEFORE, reason: REASON };

      expect(await saveCustomerName(tx, { ...input, name: '김두리' })).toBe('saved');
      // 같은 화면을 먼저 열어 둔 다른 운영자가 늦게 저장
      expect(await saveCustomerName(tx, { ...input, name: '김세나' })).toBe('NAME_CHANGED');

      expect(await nameOf(tx, customerId)).toBe('김두리');
      expect(await logsOf(tx, customerId)).toHaveLength(1);
    });
  });

  it('탈퇴한 손님과 없는 손님의 이름은 고치지 않는다', async () => {
    await withRollback(async (tx) => {
      const adminId = await createTestUser(tx);
      const { customerId } = await createTestCustomer(tx);
      await tx
        .update(customers)
        .set({ withdrawnAt: new Date('2026-12-01T12:00:00+09:00') })
        .where(eq(customers.id, customerId));
      const input = { adminId, customerId, seenName: BEFORE, name: '김두리', reason: REASON };

      expect(await saveCustomerName(tx, input)).toBe('WITHDRAWN');
      expect(await saveCustomerName(tx, { ...input, customerId: crypto.randomUUID() })).toBe(
        'CUSTOMER_NOT_FOUND',
      );

      expect(await nameOf(tx, customerId)).toBe(BEFORE);
      expect(await logsOf(tx, customerId)).toEqual([]);
    });
  });

  it('처리 기록을 남기지 못하면 이름도 고치지 않는다', async () => {
    await withRollback(async (tx) => {
      const { customerId } = await createTestCustomer(tx);
      const input = { customerId, seenName: BEFORE, name: '김두리', reason: REASON };

      // 없는 운영자라 처리 기록의 외래 키에 걸린다
      expect(
        await violatedConstraint(tx, (t) =>
          saveCustomerName(t, { ...input, adminId: crypto.randomUUID() }),
        ),
      ).toBe('admin_actions_admin_id_profiles_id_fk');
      expect(await nameOf(tx, customerId)).toBe(BEFORE);
    });
  });
});
