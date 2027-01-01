// 원장님 탈퇴·되살리기 안내가 디자이너·매니저 연결이 있는 샵에서만 그 이야기를 하는지 실제 DB로 본다(S-415, AUTH-36).
// TEST_DATABASE_URL이 있을 때만 돈다(PR 자동 검사). docs/tech-guide.md 3-4 "DB 테스트"

import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { owners, shopMembers, shops } from '@/db/schema';

import { createTestShop, createTestUser } from '../../../../../tests/db/fixtures';
import {
  closeTestDb,
  describeDb,
  type TestTx,
  withRollback,
} from '../../../../../tests/db/test-db';
import { hadStaffAtWithdrawal, hasConnectedStaff } from './account-store';

const JOINED = new Date('2026-12-01T12:00:00+09:00');
const FIRST_LEFT = new Date('2026-12-05T12:00:00+09:00');
const WITHDRAWN = new Date('2026-12-20T12:00:00+09:00');

afterAll(closeTestDb);

/** 샵과 그 원장님 계정 */
async function shopWithOwner(tx: TestTx) {
  const { shopId } = await createTestShop(tx);
  const [shop] = await tx
    .select({ ownerId: shops.ownerId })
    .from(shops)
    .where(eq(shops.id, shopId));
  return { shopId, ownerId: shop.ownerId };
}

type End = { endedAt: Date; endReason: 'removed' | 'shop_closed' };

/** 샵에 매니저 계정 하나를 잇는다. end를 주면 끝난 연결로 넣는다 */
async function connectManager(
  tx: TestTx,
  shop: { shopId: string; ownerId: string },
  end: End | null = null,
) {
  const userId = await createTestUser(tx);
  const [account] = await tx
    .insert(owners)
    .values({ userId, name: '테스트 매니저', phone: '01000000000' })
    .returning({ id: owners.id });
  await tx.insert(shopMembers).values({
    shopId: shop.shopId,
    ownerId: account.id,
    role: 'staff',
    isManager: true,
    invitedBy: shop.ownerId,
    joinedAt: JOINED,
    ...(end ? { ...end, endedBy: shop.ownerId } : {}),
  });
}

describeDb('디자이너·매니저 연결이 있는 샵인지', () => {
  it('지금 연결된 디자이너·매니저만 센다. 원장님 자신과 끝난 연결, 다른 샵의 연결은 세지 않는다', () =>
    withRollback(async (tx) => {
      const shop = await shopWithOwner(tx);
      const other = await shopWithOwner(tx);
      await connectManager(tx, other);
      await connectManager(tx, shop, { endedAt: FIRST_LEFT, endReason: 'removed' });
      expect(await hasConnectedStaff(tx, shop.shopId)).toBe(false);

      await connectManager(tx, shop);
      expect(await hasConnectedStaff(tx, shop.shopId)).toBe(true);
    }));

  it('되살릴 때는 이번 탈퇴로 끝난 연결만 본다. 그 전에 내보냈거나 지난 탈퇴 때 끝난 연결은 세지 않는다', () =>
    withRollback(async (tx) => {
      const shop = await shopWithOwner(tx);
      const input = { ownerId: shop.ownerId, withdrawnAt: WITHDRAWN };
      await connectManager(tx, shop, { endedAt: FIRST_LEFT, endReason: 'removed' });
      await connectManager(tx, shop, { endedAt: FIRST_LEFT, endReason: 'shop_closed' });
      expect(await hadStaffAtWithdrawal(tx, input)).toBe(false);

      await connectManager(tx, shop, { endedAt: WITHDRAWN, endReason: 'shop_closed' });
      expect(await hadStaffAtWithdrawal(tx, input)).toBe(true);
    }));
});
