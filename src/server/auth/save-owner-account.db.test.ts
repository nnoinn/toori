// 원장님 가입 저장(saveOwnerAccount, #47 4장)을 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// 원장님 계정·샵·정산 계좌·약관 동의(supplier·privacy 두 줄)가 한 번에 들어가는지, 시작 상태가 맞는지, 이미 있으면 아무것도 남기지 않는지 본다.

import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { owners, payoutAccounts, shopMembers, shops, termsAgreements } from '@/db/schema';

import { createTestCustomer, createTestUser, TEST_LOCATION } from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../tests/db/test-db';
import { type NewOwnerAccount, saveOwnerAccount, saveStaffAccount } from './account-store';

function newOwner(userId: string): NewOwnerAccount {
  return {
    userId,
    owner: { name: '김원장', phone: '010-0000-0000' },
    shop: {
      name: '투리헤어 중앙점',
      category: 'hair',
      phone: '031-000-0000',
      roadAddress: '경기 안산시 단원구 테스트로 1',
      jibunAddress: null,
      addressDetail: '2층',
      sido: '경기',
      sigungu: '안산시 단원구',
      sigunguCode: '41273',
      location: TEST_LOCATION,
      businessName: '투리헤어',
      representativeName: '김원장',
      businessRegistrationNumber: '0000000000',
      openedOn: '2025-03-01',
      businessDocPath: `users/${userId}/doc.jpg`,
    },
    payout: {
      bankCode: '088',
      accountNumberEncrypted: 'v1:iv:tag:cipher',
      accountLast4: '6789',
      accountHolder: '김원장',
    },
  };
}

const ownerTerms = (tx: TestTx, userId: string) =>
  tx
    .select({ accountType: termsAgreements.accountType, termsType: termsAgreements.termsType })
    .from(termsAgreements)
    .where(eq(termsAgreements.userId, userId));

describeDb('원장님 가입 저장 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('원장님 계정·샵·정산 계좌·약관 동의를 저장하고, 샵은 승인 대기·영업시간 없음·셀러 등록 전으로 시작한다', async () => {
    await withRollback(async (tx) => {
      const userId = await createTestUser(tx);
      const saved = await saveOwnerAccount(tx, newOwner(userId));

      const [owner] = await tx.select().from(owners).where(eq(owners.userId, userId));
      expect(owner).toMatchObject({ id: saved?.ownerId, name: '김원장' });

      const [shop] = await tx.select().from(shops).where(eq(shops.ownerId, owner.id));
      expect(shop).toMatchObject({
        id: saved?.shopId,
        status: 'pending',
        businessHours: [],
        businessDocPath: `users/${userId}/doc.jpg`,
        rejectionReason: null,
        reviewedAt: null,
        // 국세청 진위확인(#208)을 넘기지 않으면 확인 안 함(비움)
        ntsCheck: null,
        ntsCheckedAt: null,
      });
      expect(shop.appliedAt).toBeInstanceOf(Date);
      expect(shop.location.lat).toBeCloseTo(TEST_LOCATION.lat, 6);

      const [payout] = await tx
        .select()
        .from(payoutAccounts)
        .where(eq(payoutAccounts.shopId, shop.id));
      expect(payout).toMatchObject({
        bankCode: '088',
        accountNumberEncrypted: 'v1:iv:tag:cipher',
        accountLast4: '6789',
        pgSellerStatus: 'not_registered',
      });

      expect(
        (await ownerTerms(tx, userId)).map((row) => `${row.accountType}:${row.termsType}`).sort(),
      ).toEqual(['owner:privacy', 'owner:supplier']);
    });
  });

  it('국세청 진위확인 결과와 시각을 샵에 남기고, 결과만 있고 시각이 없으면 DB가 막는다(#208)', async () => {
    await withRollback(async (tx) => {
      const userId = await createTestUser(tx);
      const checkedAt = new Date('2026-11-22T05:30:00Z');
      const base = newOwner(userId);
      const saved = await saveOwnerAccount(tx, {
        ...base,
        shop: { ...base.shop, ntsCheck: 'unavailable', ntsCheckedAt: checkedAt },
      });
      const [shop] = await tx
        .select()
        .from(shops)
        .where(eq(shops.id, saved?.shopId ?? ''));
      expect(shop).toMatchObject({ ntsCheck: 'unavailable', ntsCheckedAt: checkedAt });

      await expect(
        tx.transaction((inner) =>
          inner.update(shops).set({ ntsCheckedAt: null }).where(eq(shops.id, shop.id)),
        ),
      ).rejects.toThrow();
    });
  });

  it('같은 로그인 정보로 고객 계정이 있어도 원장님 계정을 따로 만든다', async () => {
    await withRollback(async (tx) => {
      const { userId } = await createTestCustomer(tx);
      expect(await saveOwnerAccount(tx, newOwner(userId))).not.toBeNull();
    });
  });

  it('이미 원장님 계정이 있으면 null이고 샵·계좌·동의를 더 만들지 않는다', async () => {
    await withRollback(async (tx) => {
      const userId = await createTestUser(tx);
      await saveOwnerAccount(tx, newOwner(userId));
      const shopCount = (await tx.select().from(shops)).length;
      const termsCount = (await ownerTerms(tx, userId)).length;

      expect(await saveOwnerAccount(tx, newOwner(userId))).toBeNull();
      expect((await tx.select().from(shops)).length).toBe(shopCount);
      expect((await ownerTerms(tx, userId)).length).toBe(termsCount);
    });
  });

  it('샵 없는 원장님 쪽 계정이면 계정은 그대로 쓰고 이름·번호만 고쳐 샵을 만든다(S-415)', async () => {
    await withRollback(async (tx) => {
      const userId = await createTestUser(tx);
      const staff = await saveStaffAccount(tx, {
        userId,
        name: '박민지',
        phone: '010-0000-0001',
      });
      const saved = await saveOwnerAccount(tx, newOwner(userId));
      expect(saved?.ownerId).toBe(staff?.ownerId);

      const accounts = await tx.select().from(owners).where(eq(owners.userId, userId));
      expect(accounts).toHaveLength(1);
      expect(accounts[0]).toMatchObject({ name: '김원장', phone: '010-0000-0000' });
      expect(
        await tx
          .select({ shopId: shopMembers.shopId, role: shopMembers.role })
          .from(shopMembers)
          .where(eq(shopMembers.ownerId, accounts[0].id)),
      ).toEqual([{ shopId: saved?.shopId, role: 'owner' }]);
      expect(
        await tx
          .select({ id: payoutAccounts.id })
          .from(payoutAccounts)
          .where(eq(payoutAccounts.shopId, saved?.shopId ?? '')),
      ).toHaveLength(1);
      // 초대받을 때 한 동의는 그대로 두고, 원장님 동의를 새로 남긴다
      expect((await ownerTerms(tx, userId)).map((row) => row.termsType).sort()).toEqual([
        'privacy',
        'privacy',
        'staff',
        'supplier',
      ]);
    });
  });
});
