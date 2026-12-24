// 샵 없는 계정의 입점 신청이 다른 일과 겹칠 때(두 번 누름, 초대 받기, 탈퇴)를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다(MEMBER-13, S-415).
// 연결이 둘 이상이고 데이터가 저장(커밋)돼 있어야 해서, 따로 둔 DB(connectCommittedDb)에 저장하고 끝에 지운다.

import { and, eq, inArray, isNull } from 'drizzle-orm';
import { authUsers } from 'drizzle-orm/supabase';
import { afterAll, beforeAll, expect, it } from 'vitest';

import {
  accountWithdrawals,
  designers,
  menus,
  owners,
  payoutAccounts,
  profiles,
  shopMembers,
  shops,
  termsAgreements,
} from '@/db/schema';
import { hasRestorableWithdrawal } from '@/server/accounts/withdrawal-restore-store';
import { acceptInviteInDb } from '@/server/members/accept-store';
import { insertShopInvite } from '@/server/members/invite-store';
import { newInviteToken } from '@/server/members/invite-token';

import { createTestDesigner, createTestShop, createTestUser } from '../../../tests/db/fixtures';
import { type CommittedDb, connectCommittedDb, describeDb } from '../../../tests/db/test-db';
import { lockOwnerAccount, type NewOwnerAccount, saveOwnerAccount } from './account-store';

const NOW = new Date('2026-12-24T03:00:00Z');
const REPEAT = 5;
const PLACE = {
  location: { lng: 129.0403, lat: 35.1151 },
  sido: '부산',
  sigungu: '동시테스트구',
  sigunguCode: '26000',
};

const application = (userId: string): NewOwnerAccount => ({
  userId,
  owner: { name: '동시 신청', phone: '010-0000-0000' },
  shop: {
    ...PLACE,
    name: '[동시 테스트] 새 샵',
    category: 'hair',
    phone: '031-000-0000',
    roadAddress: '부산 동시테스트구 테스트로 1',
    jibunAddress: null,
    addressDetail: null,
    businessName: '동시 신청',
    representativeName: '동시 신청',
    businessRegistrationNumber: '0000000000',
    openedOn: '2025-03-01',
    businessDocPath: `users/${userId}/doc.jpg`,
  },
  payout: {
    bankCode: '088',
    accountNumberEncrypted: 'v1:iv:tag:cipher',
    accountLast4: '6789',
    accountHolder: '동시 신청',
  },
});

describeDb('샵 없는 계정의 입점 신청이 겹칠 때 (실제 DB, 연결 여러 개)', () => {
  let db: CommittedDb;
  let designerCount = 0;
  let inviting: { shopId: string; ownerId: string };
  const userIds: string[] = [];

  beforeAll(async () => {
    db = connectCommittedDb();
    await db.transaction(async (tx) => {
      const shop = await createTestShop(tx, {
        ...PLACE,
        status: 'approved',
        name: '[동시 테스트] 초대하는 샵',
      });
      const [row] = await tx
        .select({ ownerId: shops.ownerId })
        .from(shops)
        .where(eq(shops.id, shop.shopId));
      inviting = { shopId: shop.shopId, ownerId: row.ownerId };
      userIds.push(shop.createdBy);
    });
  });

  afterAll(async () => {
    if (!db) return;
    await db.transaction(async (tx) => {
      const ownerIds = tx
        .select({ id: owners.id })
        .from(owners)
        .where(inArray(owners.userId, userIds));
      const made = await tx
        .select({ id: shops.id })
        .from(shops)
        .where(inArray(shops.ownerId, ownerIds));
      const shopIds = made.map((shop) => shop.id);
      await tx.delete(accountWithdrawals).where(inArray(accountWithdrawals.userId, userIds));
      await tx.delete(payoutAccounts).where(inArray(payoutAccounts.shopId, shopIds));
      await tx.delete(menus).where(inArray(menus.shopId, shopIds));
      await tx.delete(designers).where(inArray(designers.shopId, shopIds));
      // 샵을 지우면 연결·초대 링크도 같이 지워진다
      await tx.delete(shops).where(inArray(shops.id, shopIds));
      await tx.delete(owners).where(inArray(owners.userId, userIds));
      await tx.delete(termsAgreements).where(inArray(termsAgreements.userId, userIds));
      await tx.delete(profiles).where(inArray(profiles.id, userIds));
      await tx.delete(authUsers).where(inArray(authUsers.id, userIds));
    });
    await db.$client.end();
  });

  /** 원장님 쪽 계정만 있고 샵이 없는 사람 */
  const shoplessUser = async () => {
    const made = await db.transaction(async (tx) => {
      const userId = await createTestUser(tx);
      const [owner] = await tx
        .insert(owners)
        .values({ userId, name: '나온 디자이너', phone: '010-0000-0000' })
        .returning({ id: owners.id });
      return { userId, ownerId: owner.id };
    });
    userIds.push(made.userId);
    return made;
  };

  const apply = async (userId: string) =>
    (await db.transaction((tx) => saveOwnerAccount(tx, application(userId)))) ? 'ok' : 'null';

  const openLinks = (ownerId: string) =>
    db
      .select({ role: shopMembers.role })
      .from(shopMembers)
      .where(and(eq(shopMembers.ownerId, ownerId), isNull(shopMembers.endedAt)));
  const shopsOf = (ownerId: string) =>
    db.select({ id: shops.id }).from(shops).where(eq(shops.ownerId, ownerId));

  it('두 번 누르면 샵은 하나만 생기고 동의도 한 번만 남는다', async () => {
    for (let round = 0; round < REPEAT; round++) {
      const { userId, ownerId } = await shoplessUser();
      const results = await Promise.all([apply(userId), apply(userId)]);
      expect(results.sort()).toEqual(['null', 'ok']);
      expect(await shopsOf(ownerId)).toHaveLength(1);
      expect(await openLinks(ownerId)).toEqual([{ role: 'owner' }]);
      expect(
        await db.select().from(termsAgreements).where(eq(termsAgreements.userId, userId)),
      ).toHaveLength(2);
    }
  });

  it('입점 신청과 다른 샵의 초대 받기를 동시에 해도 한 샵에만 연결된다', async () => {
    for (let round = 0; round < REPEAT; round++) {
      const { userId, ownerId } = await shoplessUser();
      const { tokenHash } = newInviteToken();
      await db.transaction(async (tx) => {
        const invite = await insertShopInvite(tx, {
          shopId: inviting.shopId,
          designerId: await createTestDesigner(tx, inviting.shopId, `겹침 ${++designerCount}`),
          grantManager: false,
          createdBy: inviting.ownerId,
          tokenHash,
          now: NOW,
        });
        if (!invite.ok) throw new Error(invite.error.code);
      });
      const accept = async () => {
        const result = await db.transaction((tx) =>
          acceptInviteInDb(tx, { tokenHash, userId, newAccount: null, now: NOW }),
        );
        return result.ok ? 'ok' : result.error.code;
      };
      const [applied, accepted] = await Promise.all([apply(userId), accept()]);
      const joinedOwnShop = applied === 'ok';
      expect(accepted).toBe(joinedOwnShop ? 'OTHER_SHOP_OWNER' : 'ok');
      expect(await openLinks(ownerId)).toEqual([{ role: joinedOwnShop ? 'owner' : 'staff' }]);
      expect(await shopsOf(ownerId)).toHaveLength(joinedOwnShop ? 1 : 0);
    }
  });

  it('탈퇴하는 중이면 끝날 때까지 기다렸다가 되살릴 계정이 있는 것을 본다(#154)', async () => {
    const { userId, ownerId } = await shoplessUser();
    let markWithdrawn = () => {};
    const withdrawn = new Promise<void>((resolve) => {
      markWithdrawn = resolve;
    });
    const order: string[] = [];
    const withdrawing = db.transaction(async (tx) => {
      await tx.update(owners).set({ withdrawnAt: NOW }).where(eq(owners.id, ownerId));
      await tx
        .insert(accountWithdrawals)
        .values({ userId, accountType: 'owner', ownerId, withdrawnAt: NOW });
      markWithdrawn();
      // 입점 신청이 계정 줄 앞에 와서 기다릴 시간을 준다
      await new Promise((resolve) => setTimeout(resolve, 300));
      order.push('withdrawn');
    });
    await withdrawn;
    const restorable = await db.transaction(async (tx) => {
      const account = await lockOwnerAccount(tx, userId);
      order.push('locked');
      expect(account).toBeNull();
      return hasRestorableWithdrawal(tx, { userId, accountType: 'owner', now: NOW });
    });
    await withdrawing;
    expect(order).toEqual(['withdrawn', 'locked']);
    expect(restorable).toBe(true);
  });
});
