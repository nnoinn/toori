// 샵의 수수료 등급 읽기(readShopFeeGrade, X-210, 연결 39)를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// - 살아 있는 기록이 없으면 일반이다. 시작하는 때부터 끝나는 때 직전까지 그 등급이다
// - 이어서 준 등급은 끊기지 않는다
// - 거둔 기록은 거두기 전 시각까지만 그 등급이다

import { afterAll, expect, it } from 'vitest';

import { shopFeeGrades } from '@/db/schema';

import { createTestShop, createTestUser } from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../tests/db/test-db';
import { readShopFeeGrade } from './grade-store';

const kst = (date: string) => new Date(`${date}T00:00:00+09:00`);
const justBefore = (date: Date) => new Date(date.getTime() - 1);
const OCT = kst('2027-10-01');
const NOV = kst('2027-11-01');
const JAN = kst('2028-01-01');
const APR = kst('2028-04-01');

const STANDARD = { grade: 'standard', endsAt: null };

const newShop = async (tx: TestTx) => (await createTestShop(tx, { status: 'approved' })).shopId;

/** 운영자가 준 우수(10월 1일~12월 31일) */
async function giveExcellent(
  tx: TestTx,
  shopId: string,
  values: Partial<typeof shopFeeGrades.$inferInsert> = {},
) {
  await tx.insert(shopFeeGrades).values({
    shopId,
    grade: 'excellent',
    startsAt: OCT,
    endsAt: JAN,
    reason: '가을 이벤트',
    grantedBy: await createTestUser(tx),
    ...values,
  });
}

describeDb('수수료 등급 읽기 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('기록이 없으면 일반이고, 다른 샵의 기록은 보지 않는다', async () => {
    await withRollback(async (tx) => {
      const [shopId, otherShopId] = [await newShop(tx), await newShop(tx)];
      await tx
        .insert(shopFeeGrades)
        .values({ shopId: otherShopId, grade: 'partner', startsAt: OCT });
      expect(await readShopFeeGrade(tx, { shopId, at: NOV })).toEqual(STANDARD);
      expect(await readShopFeeGrade(tx, { shopId: otherShopId, at: NOV })).toEqual({
        grade: 'partner',
        endsAt: null,
      });
    });
  });

  it('시작하는 때부터 그 등급이고, 끝나는 때부터는 일반이다', async () => {
    await withRollback(async (tx) => {
      const shopId = await newShop(tx);
      await giveExcellent(tx, shopId);
      const excellent = { grade: 'excellent', endsAt: JAN };
      expect(await readShopFeeGrade(tx, { shopId, at: justBefore(OCT) })).toEqual(STANDARD);
      expect(await readShopFeeGrade(tx, { shopId, at: OCT })).toEqual(excellent);
      expect(await readShopFeeGrade(tx, { shopId, at: justBefore(JAN) })).toEqual(excellent);
      expect(await readShopFeeGrade(tx, { shopId, at: JAN })).toEqual(STANDARD);
    });
  });

  it('이어서 준 등급은 끊기지 않는다', async () => {
    await withRollback(async (tx) => {
      const shopId = await newShop(tx);
      await giveExcellent(tx, shopId);
      await giveExcellent(tx, shopId, { startsAt: JAN, endsAt: APR });
      expect(await readShopFeeGrade(tx, { shopId, at: justBefore(JAN) })).toEqual({
        grade: 'excellent',
        endsAt: JAN,
      });
      expect(await readShopFeeGrade(tx, { shopId, at: JAN })).toEqual({
        grade: 'excellent',
        endsAt: APR,
      });
    });
  });

  it('거둔 기록은 거두기 전까지만 그 등급이다. 거둔 기간과 겹치게 새로 준 등급이 있으면 새로 준 쪽이다', async () => {
    await withRollback(async (tx) => {
      const shopId = await newShop(tx);
      await giveExcellent(tx, shopId, { revokedAt: NOV, revokeReason: '파트너로 바꿈' });
      expect(await readShopFeeGrade(tx, { shopId, at: justBefore(NOV) })).toEqual({
        grade: 'excellent',
        endsAt: JAN,
      });
      expect(await readShopFeeGrade(tx, { shopId, at: NOV })).toEqual(STANDARD);

      await tx.insert(shopFeeGrades).values({ shopId, grade: 'partner', startsAt: OCT });
      expect(await readShopFeeGrade(tx, { shopId, at: justBefore(NOV) })).toEqual({
        grade: 'partner',
        endsAt: null,
      });
    });
  });
});
