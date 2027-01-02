// 알림 보내기에서 고를 수 있는 지역(A-109, NOTI-19)을 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// 시드와 섞이지 않게, 내가 넣기 전과 뒤의 사람 수 차이를 본다

import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { customers, interestAreas, owners } from '@/db/schema';

import { createTestCustomer, createTestShop } from '../../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../../tests/db/test-db';
import { selectRegionOptions } from './queries';

/** 정선군, 영월군 */
const JEONGSEON = '51770';
const YEONGWOL = '51750';

type Options = Awaited<ReturnType<typeof selectRegionOptions>>;

const countOf = (options: Options, audience: keyof Options, code: string) =>
  options[audience].find((option) => option.code === code)?.count ?? 0;

async function customerIn(tx: TestTx, ...codes: string[]) {
  const customer = await createTestCustomer(tx);
  await tx
    .insert(interestAreas)
    .values(codes.map((sigunguCode) => ({ customerId: customer.customerId, sigunguCode })));
  return customer;
}

describeDb('알림 보내기의 지역 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('고객은 관심 동네마다 세고, 탈퇴한 고객은 세지 않으며, 시·도 이름을 같이 준다', async () => {
    await withRollback(async (tx) => {
      const before = await selectRegionOptions(tx);
      await customerIn(tx, JEONGSEON, YEONGWOL);
      await customerIn(tx, JEONGSEON);
      const gone = await customerIn(tx, JEONGSEON);
      await tx
        .update(customers)
        .set({ withdrawnAt: new Date() })
        .where(eq(customers.id, gone.customerId));

      const after = await selectRegionOptions(tx);
      const added = (code: string) =>
        countOf(after, 'customer', code) - countOf(before, 'customer', code);
      expect(added(JEONGSEON)).toBe(2);
      expect(added(YEONGWOL)).toBe(1);
      expect(after.customer.find((option) => option.code === JEONGSEON)).toMatchObject({
        name: '정선군',
        sido: '강원특별자치도',
      });
      // 사람이 많은 지역부터
      const counts = after.customer.map((option) => option.count);
      expect(counts).toEqual([...counts].sort((a, b) => b - a));
    });
  });

  it('원장님은 입점 승인된 샵의 지역으로 세고, 승인 전 샵과 탈퇴한 원장님은 세지 않는다', async () => {
    await withRollback(async (tx) => {
      const before = await selectRegionOptions(tx);
      await createTestShop(tx, { sigunguCode: JEONGSEON, status: 'approved' });
      await createTestShop(tx, { sigunguCode: JEONGSEON, status: 'pending' });
      const gone = await createTestShop(tx, { sigunguCode: JEONGSEON, status: 'approved' });
      await tx
        .update(owners)
        .set({ withdrawnAt: new Date() })
        .where(eq(owners.userId, gone.createdBy));

      const after = await selectRegionOptions(tx);
      expect(countOf(after, 'owner', JEONGSEON) - countOf(before, 'owner', JEONGSEON)).toBe(1);
    });
  });
});
