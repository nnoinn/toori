// 샘플 계정의 지금 상태 읽기 (실제 DB). 끝난 연결과 탈퇴한 계정은 없는 것으로 본다.

import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { customers, owners, profiles, shopMembers } from '@/db/schema';

import {
  createTestCustomer,
  createTestDesigner,
  createTestShop,
  createTestUser,
} from '../../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../../tests/db/test-db';

import { readSampleAccountStates } from './sample-account-store';

afterAll(closeTestDb);

const NOW = new Date('2026-12-22T03:00:00Z');

async function emailOf(tx: TestTx, userId: string): Promise<string> {
  const [row] = await tx
    .select({ email: profiles.email })
    .from(profiles)
    .where(eq(profiles.id, userId));
  return row.email ?? '';
}

describeDb('샘플 계정의 지금 상태 (실제 DB)', () => {
  it('원장님·디자이너의 샵과 역할을 읽고, 나간 계정은 샵이 없고, 없는 이메일은 결과에 없다', async () => {
    await withRollback(async (tx) => {
      const { shopId, createdBy } = await createTestShop(tx, { status: 'approved' });
      const [shopOwner] = await tx.select().from(owners).where(eq(owners.userId, createdBy));
      const designerId = await createTestDesigner(tx, shopId, '지수');
      const addStaff = async (values: Partial<typeof shopMembers.$inferInsert>) => {
        const userId = await createTestUser(tx);
        const [owner] = await tx
          .insert(owners)
          .values({ userId, name: '테스트 디자이너', phone: '000-0000-0000' })
          .returning();
        await tx.insert(shopMembers).values({
          shopId,
          ownerId: owner.id,
          role: 'staff',
          designerId,
          invitedBy: shopOwner.id,
          joinedAt: NOW,
          ...values,
          endedBy: values.endReason ? owner.id : null,
        });
        return emailOf(tx, userId);
      };
      const left = await addStaff({ endedAt: NOW, endReason: 'left' });
      const linked = await addStaff({ isManager: true });
      const owner = await emailOf(tx, createdBy);

      const states = await readSampleAccountStates(tx, [
        owner,
        linked,
        left,
        'nobody@test.invalid',
      ]);
      const shop = { name: '테스트 미용실', status: 'approved' };
      expect(Object.fromEntries(states)).toEqual({
        [owner]: {
          hasCustomer: false,
          hasOwner: true,
          shop: { ...shop, isShopOwner: true, isManager: false, designer: null },
        },
        [linked]: {
          hasCustomer: false,
          hasOwner: true,
          shop: {
            ...shop,
            isShopOwner: false,
            isManager: true,
            designer: { id: designerId, name: '지수' },
          },
        },
        [left]: { hasCustomer: false, hasOwner: true, shop: null },
      });
    });
  });

  it('고객 계정을 읽고, 탈퇴한 고객은 계정이 없는 것으로 본다', async () => {
    await withRollback(async (tx) => {
      const active = await createTestCustomer(tx);
      const withdrawn = await createTestCustomer(tx);
      await tx
        .update(customers)
        .set({ withdrawnAt: NOW })
        .where(eq(customers.id, withdrawn.customerId));
      const emails = [await emailOf(tx, active.userId), await emailOf(tx, withdrawn.userId)];

      const states = await readSampleAccountStates(tx, emails);
      expect(emails.map((email) => states.get(email))).toEqual([
        { hasCustomer: true, hasOwner: false, shop: null },
        { hasCustomer: false, hasOwner: false, shop: null },
      ]);
    });
  });
});
