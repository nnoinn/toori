// 앞으로 올릴 매물에 적용될 등급을 보여 주려고 읽는 값(readShopFeeOutlook, X-210, S-203)을 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// 이 값으로 매물 하나의 등급을 고르는 slotFeeGrade는 settlements/preview.test.ts가 본다.

import { afterAll, expect, it } from 'vitest';

import { shopFeeGrades } from '@/db/schema';

import { createTestShop, createTestUser } from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../tests/db/test-db';
import { readShopFeeOutlook } from './outlook-store';

const kst = (date: string) => new Date(`${date}T00:00:00+09:00`);
/** 5월 1일에 런칭해서 10월 31일까지 파트너를 받는다 */
const LAUNCH = { launchDate: '2026-05-01' };
const PERIOD_ENDS = kst('2026-11-01');
const AUG = kst('2026-08-01');
const SEP = kst('2026-09-01');

const newShop = async (tx: TestTx) => (await createTestShop(tx, { status: 'approved' })).shopId;

async function giveExcellent(tx: TestTx, shopId: string, startsAt: Date, endsAt: Date) {
  const grantedBy = await createTestUser(tx);
  await tx
    .insert(shopFeeGrades)
    .values({ shopId, grade: 'excellent', startsAt, endsAt, reason: '이벤트', grantedBy });
}

describeDb('앞으로의 수수료 등급 읽기 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('아직 파트너가 아닌 샵은 기간이 끝나기 전까지만 언제까지 첫 매물을 올리면 되는지 준다', async () => {
    await withRollback(async (tx) => {
      const shopId = await newShop(tx);
      const standard = { grade: 'standard', endsAt: null };
      const at = (now: Date, options: { launchDate: string | null } = LAUNCH) =>
        readShopFeeOutlook(tx, { shopId, now }, options);
      expect(await at(AUG)).toEqual({ ...standard, partnerUntil: PERIOD_ENDS });
      expect(await at(new Date(PERIOD_ENDS.getTime() - 1))).toEqual({
        ...standard,
        partnerUntil: PERIOD_ENDS,
      });
      expect(await at(PERIOD_ENDS)).toEqual({ ...standard, partnerUntil: null });
      // 런칭일을 정하기 전에는 기한을 말할 수 없다
      expect(await at(AUG, { launchDate: null })).toEqual({ ...standard, partnerUntil: null });
    });
  });

  it('파트너인 샵과 파트너를 거둔 샵에는 기한을 주지 않는다', async () => {
    await withRollback(async (tx) => {
      const [partner, revoked] = [await newShop(tx), await newShop(tx)];
      await tx
        .insert(shopFeeGrades)
        .values({ shopId: partner, grade: 'partner', startsAt: kst('2026-06-01') });
      await tx.insert(shopFeeGrades).values({
        shopId: revoked,
        grade: 'partner',
        startsAt: kst('2026-06-01'),
        revokedAt: kst('2026-07-01'),
        revokeReason: '허위 매물',
      });
      expect(await readShopFeeOutlook(tx, { shopId: partner, now: AUG }, LAUNCH)).toEqual({
        grade: 'partner',
        endsAt: null,
        partnerUntil: null,
      });
      expect(await readShopFeeOutlook(tx, { shopId: revoked, now: AUG }, LAUNCH)).toEqual({
        grade: 'standard',
        endsAt: null,
        partnerUntil: null,
      });
    });
  });

  it('우수가 끝나는 때에 바로 이어지는 등급을 미리 받았으면 그 등급이 끝나는 때까지다. 하루라도 비면 앞 등급까지만이다', async () => {
    await withRollback(async (tx) => {
      const [continued, gap] = [await newShop(tx), await newShop(tx)];
      await giveExcellent(tx, continued, kst('2026-07-01'), SEP);
      await giveExcellent(tx, continued, SEP, kst('2026-10-01'));
      await giveExcellent(tx, continued, kst('2026-10-01'), kst('2027-01-01'));
      await giveExcellent(tx, gap, kst('2026-07-01'), SEP);
      await giveExcellent(tx, gap, kst('2026-09-02'), kst('2026-10-01'));
      const endsAtOf = async (shopId: string) =>
        (await readShopFeeOutlook(tx, { shopId, now: AUG }, LAUNCH)).endsAt;
      expect(await endsAtOf(continued)).toEqual(kst('2027-01-01'));
      expect(await endsAtOf(gap)).toEqual(SEP);
    });
  });
});
