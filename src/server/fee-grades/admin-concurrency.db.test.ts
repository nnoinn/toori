// 같은 샵의 수수료 등급을 두 운영자가 같이 바꾸거나, 바꾸는 동안 파트너를 저절로 주는 작업이 돌 때(A-118, OPS-57)를
// 실제 DB(TEST_DATABASE_URL이 있을 때만)와 연결 여러 개로 확인한다. 모두 샵 줄을 먼저 잠가서 늦은 쪽은 앞쪽이 바꾼 등급을 본다.
// 데이터가 저장(커밋)돼 있어야 해서, 따로 둔 DB(connectCommittedDb)에 저장하고 끝에 지운다.

import { eq } from 'drizzle-orm';
import { authUsers } from 'drizzle-orm/supabase';
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { getDb } from '@/db';
import { adminActions, menus, owners, profiles, shopFeeGrades, shops, slots } from '@/db/schema';

import { createTestShop, createTestUser, testSlot } from '../../../tests/db/fixtures';
import { type CommittedDb, connectCommittedDb, describeDb } from '../../../tests/db/test-db';
import { changeFeeGradeInTx, type FeeGradeTarget } from './admin-store';
import { grantDuePartners } from './partner-store';

const NOW = new Date('2026-11-01T09:00:00+09:00');
const UNTIL_DEC: FeeGradeTarget = {
  grade: 'excellent',
  endsAt: new Date('2027-01-01T00:00:00+09:00'),
};

describeDb('수수료 등급을 같이 바꿀 때 (실제 DB, 연결 여러 개)', () => {
  let db: CommittedDb;
  let made: { shopId: string; adminId: string; ownerUserId: string };

  beforeEach(async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    db ??= connectCommittedDb({ lock_timeout: 5000 });
    made = await db.transaction(async (tx) => {
      const shop = await createTestShop(tx, {
        status: 'approved',
        name: '[동시 테스트] 등급 바꾸기 샵',
        location: { lng: 129.0756, lat: 35.1796 },
        sido: '부산',
        sigungu: '동시테스트구',
      });
      const adminId = await createTestUser(tx);
      await tx.insert(slots).values(testSlot(shop, '10:00', '11:00'));
      return { shopId: shop.shopId, adminId, ownerUserId: shop.createdBy };
    });
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await db.transaction(async (tx) => {
      await tx.delete(slots).where(eq(slots.shopId, made.shopId));
      await tx.delete(menus).where(eq(menus.shopId, made.shopId));
      // 등급 기록은 샵을 지울 때 같이 지워진다. 운영자 작업 기록은 지울 수 없어서 운영자 계정과 함께 남긴다
      await tx.delete(shops).where(eq(shops.id, made.shopId));
      await tx.delete(owners).where(eq(owners.userId, made.ownerUserId));
      await tx.delete(profiles).where(eq(profiles.id, made.ownerUserId));
      await tx.delete(authUsers).where(eq(authUsers.id, made.ownerUserId));
    });
  });

  afterAll(() => db?.$client.end());

  const change = (target: FeeGradeTarget, reason: string) =>
    (db as unknown as ReturnType<typeof getDb>).transaction((tx) =>
      changeFeeGradeInTx(tx, {
        shopId: made.shopId,
        seenGradeId: null,
        target,
        reason,
        adminId: made.adminId,
        now: NOW,
      }),
    );
  const live = async () =>
    (
      await db
        .select({ grade: shopFeeGrades.grade, revokedAt: shopFeeGrades.revokedAt })
        .from(shopFeeGrades)
        .where(eq(shopFeeGrades.shopId, made.shopId))
    ).filter((row) => row.revokedAt === null);

  it('여러 운영자가 같은 화면에서 같이 눌러도 한 명만 저장되고, 나머지는 그 사이 바뀌었다는 답을 받는다', async () => {
    const results = await Promise.all(
      ['가', '나', '다', '라'].map((who) => change(UNTIL_DEC, who)),
    );
    expect(results.map((result) => (result.ok ? 'OK' : result.error.code)).sort()).toEqual([
      'GRADE_CHANGED',
      'GRADE_CHANGED',
      'GRADE_CHANGED',
      'OK',
    ]);
    expect(await live()).toEqual([{ grade: 'excellent', revokedAt: null }]);
    const logs = await db
      .select({ id: adminActions.id })
      .from(adminActions)
      .where(eq(adminActions.targetId, made.shopId));
    expect(logs).toHaveLength(1);
  });

  it('파트너를 저절로 주는 작업과 같이 돌아도 끝나면 파트너 하나만 살아 있고, 아무것도 실패하지 않는다', async () => {
    const [changed] = await Promise.all([
      change(UNTIL_DEC, '이벤트'),
      grantDuePartners(db as unknown as ReturnType<typeof getDb>, NOW),
    ]);
    // 작업이 먼저면 운영자 쪽이 '그 사이 바뀜', 운영자가 먼저면 작업이 우수를 거두고 파트너로 바꾼다
    expect(['OK', 'GRADE_CHANGED']).toContain(changed.ok ? 'OK' : changed.error.code);
    expect(await live()).toEqual([{ grade: 'partner', revokedAt: null }]);
  });
});
