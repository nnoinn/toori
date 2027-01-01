// 운영자의 수수료 등급 바꾸기 저장 (A-118, X-210, OPS-57)을 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.

import { and, asc, desc, eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { adminActions, shopFeeGrades, shops } from '@/db/schema';

import { createTestShop, createTestUser } from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../tests/db/test-db';
import { changeFeeGradeInTx, type FeeGradeTarget } from './admin-store';
import { readShopFeeGrade } from './grade-store';
import { grantPartnerIfDue } from './partner-store';

const kst = (text: string) => new Date(`${text}+09:00`);
const OCT = kst('2027-10-01T00:00:00');
const NOW = kst('2027-12-20T15:00:00');
const FEB = kst('2028-02-01T00:00:00');
const MAR = kst('2028-03-01T00:00:00');

const PARTNER: FeeGradeTarget = { grade: 'partner' };
const UNTIL_JAN: FeeGradeTarget = { grade: 'excellent', endsAt: FEB };
const ENDED: FeeGradeTarget = { grade: 'standard', code: 'false_listing' };

async function setup(tx: TestTx, status: 'approved' | 'pending' | 'withdrawn' = 'approved') {
  const { shopId } = await createTestShop(tx, { status });
  const adminId = await createTestUser(tx);
  const change = (target: FeeGradeTarget, seenGradeId: string | null, now = NOW) =>
    changeFeeGradeInTx(tx, { shopId, seenGradeId, target, reason: '가을 이벤트', adminId, now });
  return { shopId, adminId, change };
}

/** 살아 있는 등급 기록의 id. 없으면 null */
async function liveId(tx: TestTx, shopId: string): Promise<string | null> {
  const rows = await tx
    .select({ id: shopFeeGrades.id, revokedAt: shopFeeGrades.revokedAt })
    .from(shopFeeGrades)
    .where(eq(shopFeeGrades.shopId, shopId));
  return rows.find((row) => row.revokedAt === null)?.id ?? null;
}

const recordsOf = (tx: TestTx, shopId: string) =>
  tx
    .select({
      grade: shopFeeGrades.grade,
      startsAt: shopFeeGrades.startsAt,
      endsAt: shopFeeGrades.endsAt,
      reason: shopFeeGrades.reason,
      grantedBy: shopFeeGrades.grantedBy,
      revokedAt: shopFeeGrades.revokedAt,
      revokedBy: shopFeeGrades.revokedBy,
      revokeReason: shopFeeGrades.revokeReason,
    })
    .from(shopFeeGrades)
    .where(eq(shopFeeGrades.shopId, shopId))
    .orderBy(asc(shopFeeGrades.startsAt), desc(shopFeeGrades.grade));

const memosOf = async (tx: TestTx, shopId: string) =>
  (
    await tx
      .select({ memo: adminActions.memo, adminId: adminActions.adminId })
      .from(adminActions)
      .where(and(eq(adminActions.targetId, shopId), eq(adminActions.action, 'shop.fee_grade')))
  ).map((row) => [row.adminId, row.memo]);

const codeOf = (result: Awaited<ReturnType<typeof changeFeeGradeInTx>>) =>
  result.ok ? 'OK' : result.error.code;

const NOT_REVOKED = { revokedAt: null, revokedBy: null, revokeReason: null };

describeDb('운영자의 수수료 등급 바꾸기 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('일반인 샵에 우수를 주면 저장한 때부터 마지막 날까지 우수이고, 누가 왜 줬는지와 작업 기록이 남는다', async () => {
    await withRollback(async (tx) => {
      const { shopId, adminId, change } = await setup(tx);
      const saved = await change(UNTIL_JAN, null);
      const id = await liveId(tx, shopId);
      expect(saved).toEqual({
        ok: true,
        data: {
          changeKey: `given:${id}`,
          change: { before: 'standard', after: 'excellent', endsAt: FEB },
        },
      });
      expect(await recordsOf(tx, shopId)).toEqual([
        {
          grade: 'excellent',
          startsAt: NOW,
          endsAt: FEB,
          reason: '가을 이벤트',
          grantedBy: adminId,
          ...NOT_REVOKED,
        },
      ]);
      expect(await memosOf(tx, shopId)).toEqual([
        [adminId, '일반 → 우수(2028-01-31까지): 가을 이벤트'],
      ]);
      // 바꾸기 직전에 결제한 예약은 그때의 등급(일반)이다
      const before = await readShopFeeGrade(tx, { shopId, at: new Date(NOW.getTime() - 1) });
      expect(before.grade).toBe('standard');
      expect((await readShopFeeGrade(tx, { shopId, at: NOW })).grade).toBe('excellent');
    });
  });

  it('우수의 마지막 날을 바꾸거나 파트너로 바꾸면, 앞 기록은 거둔 채로 남고 새 기록이 더해진다', async () => {
    await withRollback(async (tx) => {
      const { shopId, adminId, change } = await setup(tx);
      await change(UNTIL_JAN, null, OCT);
      const first = await liveId(tx, shopId);
      const longer = await change({ grade: 'excellent', endsAt: MAR }, first);
      expect(longer).toMatchObject({
        ok: true,
        data: { change: { before: 'excellent', after: 'excellent', endsAt: MAR } },
      });
      const second = await liveId(tx, shopId);
      const later = new Date(NOW.getTime() + 1000);
      expect(codeOf(await change(PARTNER, second, later))).toBe('OK');

      const gave = { reason: '가을 이벤트', grantedBy: adminId };
      const took = { revokedBy: adminId, revokeReason: '가을 이벤트' };
      expect(await recordsOf(tx, shopId)).toEqual([
        { grade: 'excellent', startsAt: OCT, endsAt: FEB, ...gave, revokedAt: NOW, ...took },
        { grade: 'excellent', startsAt: NOW, endsAt: MAR, ...gave, revokedAt: later, ...took },
        { grade: 'partner', startsAt: later, endsAt: null, ...gave, ...NOT_REVOKED },
      ]);
    });
  });

  it('파트너를 끝내면 일반이 되고, 고른 사유와 운영자 사유가 같이 남는다. 저절로 되살아나지 않고 운영자는 다시 줄 수 있다', async () => {
    await withRollback(async (tx) => {
      const { shopId, adminId, change } = await setup(tx);
      await change(PARTNER, null, OCT);
      const partner = await liveId(tx, shopId);
      const ended = await change(ENDED, partner);
      expect(ended).toEqual({
        ok: true,
        data: {
          changeKey: `ended:${partner}`,
          change: { before: 'partner', after: 'standard', endsAt: null },
        },
      });
      const [record] = await recordsOf(tx, shopId);
      expect(record).toMatchObject({
        grade: 'partner',
        revokedAt: NOW,
        revokedBy: adminId,
        revokeReason: '허위 매물을 올린 것을 확인했어요: 가을 이벤트',
      });
      expect(await memosOf(tx, shopId)).toContainEqual([
        adminId,
        '파트너 → 일반, 허위 매물을 올린 것을 확인했어요: 가을 이벤트',
      ]);
      expect((await readShopFeeGrade(tx, { shopId, at: NOW })).grade).toBe('standard');
      expect(await grantPartnerIfDue(tx, { shopId, now: NOW })).toBe(false);
      expect(codeOf(await change(PARTNER, null, new Date(NOW.getTime() + 1)))).toBe('OK');
    });
  });

  it('창을 연 뒤에 등급이 바뀌었거나 이미 저장된 것을 다시 누르면 막고, 기록을 더하지 않는다', async () => {
    await withRollback(async (tx) => {
      const { shopId, change } = await setup(tx);
      expect(codeOf(await change(UNTIL_JAN, null))).toBe('OK');
      // 답을 못 받고 같은 것을 다시 누름
      expect(codeOf(await change(UNTIL_JAN, null))).toBe('GRADE_CHANGED');
      const excellent = await liveId(tx, shopId);
      // 창을 열어 둔 사이 우수가 끝남
      expect(codeOf(await change(PARTNER, excellent, FEB))).toBe('GRADE_CHANGED');
      expect(codeOf(await change(ENDED, excellent))).toBe('OK');
      expect(codeOf(await change(ENDED, excellent))).toBe('GRADE_CHANGED');
      expect(await recordsOf(tx, shopId)).toHaveLength(1);
      expect(await memosOf(tx, shopId)).toHaveLength(2);
    });
  });

  it('우수의 마지막 날은 오늘까지 받고, 이미 지난 날은 막는다(그날 밤 12시가 되는 순간부터 지난 날이다)', async () => {
    await withRollback(async (tx) => {
      const { shopId, change } = await setup(tx);
      expect(codeOf(await change(UNTIL_JAN, null, FEB))).toBe('LAST_DAY_PASSED');
      expect(await recordsOf(tx, shopId)).toEqual([]);
      expect(codeOf(await change(UNTIL_JAN, null, new Date(FEB.getTime() - 1)))).toBe('OK');
    });
  });

  it('지금과 같은 등급으로는 바꾸지 않고, 파트너는 우수로 바꾸지 않는다', async () => {
    await withRollback(async (tx) => {
      const { shopId, change } = await setup(tx);
      expect(codeOf(await change(ENDED, null))).toBe('SAME_GRADE');
      await change(UNTIL_JAN, null);
      const excellent = await liveId(tx, shopId);
      expect(codeOf(await change(UNTIL_JAN, excellent))).toBe('SAME_GRADE');
      await change(PARTNER, excellent);
      const partner = await liveId(tx, shopId);
      expect(codeOf(await change(PARTNER, partner))).toBe('SAME_GRADE');
      expect(codeOf(await change(UNTIL_JAN, partner))).toBe('PARTNER_TO_EXCELLENT');
      expect(await liveId(tx, shopId)).toBe(partner);
    });
  });

  it('미리 준 다음 기간이 있으면 같이 거둬서 새 등급과 겹치지 않는다. 이미 끝난 기록은 건드리지 않는다', async () => {
    await withRollback(async (tx) => {
      const { shopId, adminId, change } = await setup(tx);
      const given = { shopId, grade: 'excellent', reason: '미리', grantedBy: adminId };
      await tx.insert(shopFeeGrades).values([
        { ...given, startsAt: OCT, endsAt: kst('2027-11-01T00:00:00') },
        { ...given, startsAt: FEB, endsAt: MAR },
      ]);
      expect(codeOf(await change(PARTNER, null))).toBe('OK');
      expect(
        (await recordsOf(tx, shopId)).map((row) => [row.grade, row.startsAt, row.revokedAt]),
      ).toEqual([
        ['excellent', OCT, null],
        ['partner', NOW, null],
        ['excellent', FEB, NOW],
      ]);
    });
  });

  it('없는 샵, 탈퇴한 샵, 한 번도 승인되지 않은 샵은 막고, 승인됐다가 업종을 바꿔 다시 심사받는 샵은 바꿀 수 있다', async () => {
    await withRollback(async (tx) => {
      const missing = await changeFeeGradeInTx(tx, {
        shopId: '00000000-0000-4000-8000-000000000000',
        seenGradeId: null,
        target: PARTNER,
        reason: '-',
        adminId: await createTestUser(tx),
        now: NOW,
      });
      expect(codeOf(missing)).toBe('SHOP_NOT_FOUND');

      const withdrawn = await setup(tx);
      await tx.update(shops).set({ status: 'withdrawn' }).where(eq(shops.id, withdrawn.shopId));
      expect(codeOf(await withdrawn.change(PARTNER, null))).toBe('SHOP_WITHDRAWN');

      const pending = await setup(tx, 'pending');
      expect(codeOf(await pending.change(PARTNER, null))).toBe('SHOP_NOT_APPROVED');
      const log = { targetType: 'shop', targetId: pending.shopId, adminId: pending.adminId };
      await tx.insert(adminActions).values({ ...log, action: 'shop.reject' });
      expect(codeOf(await pending.change(PARTNER, null))).toBe('SHOP_NOT_APPROVED');
      await tx.insert(adminActions).values({ ...log, action: 'shop.approve' });
      expect(codeOf(await pending.change(PARTNER, null))).toBe('OK');
    });
  });
});
