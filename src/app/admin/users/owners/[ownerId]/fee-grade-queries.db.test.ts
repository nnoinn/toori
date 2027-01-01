// 원장님 상세의 수수료 등급 기록 읽기 (A-118, OPS-57)를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.

import { afterAll, expect, it } from 'vitest';

import { adminProfiles, shopFeeGrades } from '@/db/schema';
import { FALLBACK_ADMIN_NAME } from '@/server/admin/admin-name';

import { createTestShop, createTestUser } from '../../../../../../tests/db/fixtures';
import { closeTestDb, describeDb, withRollback } from '../../../../../../tests/db/test-db';
import { selectFeeGradeRecords } from './fee-grade-queries';

const OCT = new Date('2027-10-01T00:00:00+09:00');
const NOV = new Date('2027-11-01T00:00:00+09:00');
const DEC = new Date('2027-12-01T00:00:00+09:00');

describeDb('수수료 등급 기록 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('그 샵의 기록을 최근에 준 것부터 모두, 준 운영자와 거둔 운영자의 이름과 함께 읽는다. 저절로 한 것은 이름이 없다', async () => {
    await withRollback(async (tx) => {
      const { shopId } = await createTestShop(tx, { status: 'approved' });
      const other = await createTestShop(tx, { status: 'approved' });
      const named = await createTestUser(tx);
      const unnamed = await createTestUser(tx);
      await tx.insert(adminProfiles).values({ userId: named, name: '테스트 운영자' });
      await tx.insert(shopFeeGrades).values([
        {
          shopId,
          grade: 'excellent',
          startsAt: OCT,
          endsAt: DEC,
          reason: '이벤트',
          grantedBy: unnamed,
          createdAt: OCT,
          revokedAt: NOV,
          revokedBy: named,
          revokeReason: '잘못 줌',
        },
        { shopId, grade: 'partner', startsAt: NOV, createdAt: NOV },
        { shopId: other.shopId, grade: 'partner', startsAt: NOV, createdAt: NOV },
      ]);

      const records = await selectFeeGradeRecords(tx, shopId);
      expect(records?.map(({ id, ...record }) => ({ hasId: id.length > 0, ...record }))).toEqual([
        {
          hasId: true,
          grade: 'partner',
          startsAt: NOV,
          endsAt: null,
          reason: null,
          givenBy: null,
          revokedAt: null,
          revokeReason: null,
          revokedBy: null,
        },
        {
          hasId: true,
          grade: 'excellent',
          startsAt: OCT,
          endsAt: DEC,
          reason: '이벤트',
          givenBy: FALLBACK_ADMIN_NAME,
          revokedAt: NOV,
          revokeReason: '잘못 줌',
          revokedBy: '테스트 운영자',
        },
      ]);
    });
  });

  it('승인된 샵에 기록이 없으면 빈 목록(일반), 한 번도 승인되지 않은 샵이면 null이다', async () => {
    await withRollback(async (tx) => {
      const approved = await createTestShop(tx, { status: 'approved' });
      const pending = await createTestShop(tx, { status: 'pending' });
      expect(await selectFeeGradeRecords(tx, approved.shopId)).toEqual([]);
      expect(await selectFeeGradeRecords(tx, pending.shopId)).toBeNull();
    });
  });
});
