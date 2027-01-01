// 한 번이라도 승인된 샵인지 (X-210, A-118)를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.

import { and, inArray } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { adminActions, shops } from '@/db/schema';

import { createTestShop, createTestUser } from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, withRollback } from '../../../tests/db/test-db';
import { everApprovedShop } from './ever-approved';

describeDb('한 번이라도 승인된 샵 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('지금 승인된 샵과 승인한 기록(운영자·AI)이 있는 샵만이다. 반려 기록이나 다른 대상의 기록은 세지 않는다', async () => {
    await withRollback(async (tx) => {
      const adminId = await createTestUser(tx);
      const shop = async (status: 'approved' | 'pending' | 'rejected', action?: string) => {
        const { shopId } = await createTestShop(tx, {
          status,
          ...(status === 'rejected' && { rejectionReason: '사유' }),
        });
        if (action) {
          const [targetType, name] = action.split(':');
          await tx.insert(adminActions).values({
            targetType,
            targetId: shopId,
            action: name,
            adminId: name === 'shop.auto_approve' ? null : adminId,
          });
        }
        return shopId;
      };
      const approved = [
        await shop('approved'),
        await shop('pending', 'shop:shop.approve'),
        await shop('rejected', 'shop:shop.auto_approve'),
      ];
      const never = [
        await shop('pending'),
        await shop('pending', 'shop:shop.reject'),
        await shop('pending', 'owner:shop.approve'),
      ];
      const rows = await tx
        .select({ id: shops.id })
        .from(shops)
        .where(and(inArray(shops.id, [...approved, ...never]), everApprovedShop(tx)));
      expect(rows.map((row) => row.id).sort()).toEqual([...approved].sort());
    });
  });
});
