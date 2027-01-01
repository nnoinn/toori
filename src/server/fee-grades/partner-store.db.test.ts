// 파트너 저절로 주기(X-210, SETTLE-24)를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// 작업과 결제 확정이 겹칠 때는 partner-concurrency.db.test.ts, 확정하는 자리에서 주는 것은 confirm-store.db.test.ts가 본다.
// 테스트 DB에는 다른 샵도 있을 수 있어서, 이 테스트가 만든 샵의 기록만 보고 맞춘다.

import { asc, eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { getDb } from '@/db';
import { shopFeeGrades, shops, slots, slotWindows } from '@/db/schema';

import {
  createTestShop,
  createTestUser,
  type TestShop,
  testSlot,
} from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../tests/db/test-db';
import { grantDuePartners, grantPartnerIfDue, PARTNER_REPLACED_REASON } from './partner-store';

type Db = ReturnType<typeof getDb>;

const kst = (text: string) => new Date(`${text}+09:00`);
/** 5월 1일에 런칭해서 10월 31일까지 파트너를 받는다 */
const LAUNCH = { launchDate: '2026-05-01' };
const PERIOD_ENDS = kst('2026-11-01T00:00:00');
const LAST_MOMENT = new Date(PERIOD_ENDS.getTime() - 1);
const AUG = kst('2026-08-10T10:00:00');
/** 기간이 끝나고 한참 뒤에 작업이 돈 때 */
const NOW = kst('2026-11-20T10:00:00');

const grant = (tx: TestTx, now = NOW, options: { launchDate: string | null } = LAUNCH) =>
  grantDuePartners(tx as unknown as Db, now, options);

const newShop = (tx: TestTx, shop: Parameters<typeof createTestShop>[1] = {}) =>
  createTestShop(tx, { status: 'approved', ...shop });

/** 한 시술 매물 하나. 게시 시각과 마감한 시각만 바꾼다 */
const addSlot = (
  tx: TestTx,
  shop: TestShop,
  publishAt: Date,
  extra: Partial<typeof slots.$inferInsert> = {},
) => tx.insert(slots).values(testSlot(shop, '10:00', '11:00', { publishAt, ...extra }));

const addWindow = (
  tx: TestTx,
  shop: TestShop,
  publishAt: Date,
  extra: Partial<typeof slotWindows.$inferInsert> = {},
) =>
  tx.insert(slotWindows).values({
    shopId: shop.shopId,
    startAt: kst('2026-11-02T10:00:00'),
    endAt: kst('2026-11-02T14:00:00'),
    publishAt,
    status: 'published',
    createdBy: shop.createdBy,
    ...extra,
  });

/** 그 샵의 등급 기록 모두(만든 순서가 아니라 시작 순서) */
const gradesOf = (tx: TestTx, { shopId }: { shopId: string }) =>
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
    .orderBy(asc(shopFeeGrades.startsAt), asc(shopFeeGrades.grade));

/** 저절로 준 파트너 기록. 시작은 첫 매물이 게시된 때다 */
const partnerFrom = (startsAt: Date) => ({
  grade: 'partner',
  startsAt,
  endsAt: null,
  reason: null,
  grantedBy: null,
  revokedAt: null,
  revokedBy: null,
  revokeReason: null,
});

describeDb('파트너 저절로 주기 (실제 DB)', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  afterAll(closeTestDb);

  it('기간이 끝나기 직전에 처음 게시한 샵은 파트너, 끝난 순간부터 처음 게시한 샵은 일반이다. 기간이 끝난 뒤에 돌아도 게시한 때로 본다', async () => {
    await withRollback(async (tx) => {
      const beforeLaunch = await newShop(tx);
      await addSlot(tx, beforeLaunch, kst('2026-04-20T10:00:00'));
      const last = await newShop(tx);
      await addSlot(tx, last, LAST_MOMENT);
      // 기간 안에 가입했어도 끝난 뒤에 처음 게시했다
      const late = await newShop(tx, { createdAt: AUG });
      await addSlot(tx, late, PERIOD_ENDS);
      const noSlot = await newShop(tx, { createdAt: AUG });

      await grant(tx);

      expect(await gradesOf(tx, beforeLaunch)).toEqual([partnerFrom(kst('2026-04-20T10:00:00'))]);
      expect(await gradesOf(tx, last)).toEqual([partnerFrom(LAST_MOMENT)]);
      expect(await gradesOf(tx, late)).toEqual([]);
      expect(await gradesOf(tx, noSlot)).toEqual([]);
    });
  });

  it('예약을 확정하는 자리에서 볼 때도 기간의 끝은 같다. 기록했으면 true, 조건이 안 되거나 이미 있으면 false다', async () => {
    await withRollback(async (tx) => {
      const at = ({ shopId }: TestShop, now = NOW) =>
        grantPartnerIfDue(tx, { shopId, now }, LAUNCH);
      const last = await newShop(tx);
      await addSlot(tx, last, LAST_MOMENT);
      const late = await newShop(tx);
      await addSlot(tx, late, PERIOD_ENDS);
      const noSlot = await newShop(tx);

      // 아직 게시되지 않은 때에는 주지 않는다
      expect(await at(last, AUG)).toBe(false);
      expect(await at(last)).toBe(true);
      expect(await at(last)).toBe(false);
      expect(await at(late)).toBe(false);
      expect(await at(noSlot)).toBe(false);
      expect(await gradesOf(tx, last)).toEqual([partnerFrom(LAST_MOMENT)]);
      expect(await gradesOf(tx, late)).toEqual([]);
    });
  });

  it('런칭일이 비어 있으면 기간의 끝을 몰라서, 매물을 게시한 샵을 모두 파트너로 기록한다', async () => {
    await withRollback(async (tx) => {
      const shop = await newShop(tx);
      await addSlot(tx, shop, PERIOD_ENDS);
      await grant(tx, NOW, { launchDate: null });
      expect(await gradesOf(tx, shop)).toEqual([partnerFrom(PERIOD_ENDS)]);
    });
  });

  it('아직 게시되지 않았거나 게시되기 전에 마감한 매물은 세지 않고, 게시된 뒤 마감하거나 취소된 매물은 센다', async () => {
    await withRollback(async (tx) => {
      const scheduled = await newShop(tx);
      await addSlot(tx, scheduled, AUG, { status: 'scheduled' });
      const closedBefore = await newShop(tx);
      await addSlot(tx, closedBefore, AUG, {
        status: 'closed',
        closeReason: 'mistake',
        closedAt: AUG,
      });
      const closedAfter = await newShop(tx);
      await addSlot(tx, closedAfter, AUG, {
        status: 'closed',
        closeReason: 'mistake',
        closedAt: new Date(AUG.getTime() + 1),
      });
      const cancelled = await newShop(tx);
      await addSlot(tx, cancelled, AUG, { status: 'cancelled' });

      await grant(tx, new Date(AUG.getTime() - 1));
      for (const shop of [scheduled, closedBefore, closedAfter, cancelled]) {
        expect(await gradesOf(tx, shop)).toEqual([]);
      }

      // 상태를 게시중으로 바꾸는 작업은 없어서, 게시 시각이 되면 저장된 상태가 게시예정이어도 게시된 것이다
      await grant(tx, AUG);
      expect(await gradesOf(tx, scheduled)).toEqual([partnerFrom(AUG)]);
      expect(await gradesOf(tx, closedBefore)).toEqual([]);
      expect(await gradesOf(tx, closedAfter)).toEqual([partnerFrom(AUG)]);
      expect(await gradesOf(tx, cancelled)).toEqual([partnerFrom(AUG)]);
    });
  });

  it('시간대 매물도 같은 규칙으로 센다. 한 시술 매물과 둘 다 있으면 먼저 게시된 쪽이 시작이다', async () => {
    await withRollback(async (tx) => {
      const before = new Date(AUG.getTime() - 60_000);
      const windowOnly = await newShop(tx);
      await addWindow(tx, windowOnly, LAST_MOMENT);
      const late = await newShop(tx);
      await addWindow(tx, late, PERIOD_ENDS);
      const closedBefore = await newShop(tx);
      await addWindow(tx, closedBefore, AUG, {
        status: 'closed',
        closeReason: 'mistake',
        closedAt: before,
      });
      const windowFirst = await newShop(tx);
      await addWindow(tx, windowFirst, before);
      await addSlot(tx, windowFirst, AUG);
      const slotFirst = await newShop(tx);
      await addWindow(tx, slotFirst, AUG);
      await addSlot(tx, slotFirst, before);

      await grant(tx);

      expect(await gradesOf(tx, windowOnly)).toEqual([partnerFrom(LAST_MOMENT)]);
      expect(await gradesOf(tx, late)).toEqual([]);
      expect(await gradesOf(tx, closedBefore)).toEqual([]);
      expect(await gradesOf(tx, windowFirst)).toEqual([partnerFrom(before)]);
      expect(await gradesOf(tx, slotFirst)).toEqual([partnerFrom(before)]);
    });
  });

  it('여러 번 돌아도 기록은 하나다. 운영자가 거둔 파트너는 저절로 되살아나지 않는다', async () => {
    await withRollback(async (tx) => {
      const shop = await newShop(tx);
      await addSlot(tx, shop, AUG);
      const revoked = await newShop(tx);
      await addSlot(tx, revoked, AUG);
      const revokedBy = await createTestUser(tx);
      await tx.insert(shopFeeGrades).values({
        shopId: revoked.shopId,
        grade: 'partner',
        startsAt: AUG,
        revokedAt: kst('2026-09-01T10:00:00'),
        revokedBy,
        revokeReason: '허위 매물',
      });
      const before = await gradesOf(tx, revoked);

      expect((await grant(tx)).granted).toBeGreaterThanOrEqual(1);
      expect(await grant(tx)).toEqual({ granted: 0, failed: 0 });

      expect(await gradesOf(tx, shop)).toEqual([partnerFrom(AUG)]);
      expect(before).toHaveLength(1);
      expect(await gradesOf(tx, revoked)).toEqual(before);
    });
  });

  it('살아 있거나 미리 준 우수는 까닭을 남기고 거둔 뒤 파트너로 바꾼다. 이미 끝났거나 거둔 기록은 그대로 둔다', async () => {
    await withRollback(async (tx) => {
      const shop = await newShop(tx);
      await addSlot(tx, shop, AUG);
      const grantedBy = await createTestUser(tx);
      const excellent = (startsAt: Date, endsAt: Date) => ({
        shopId: shop.shopId,
        grade: 'excellent',
        startsAt,
        endsAt,
        reason: '여름 이벤트',
        grantedBy,
      });
      const JUL = kst('2026-07-01T00:00:00');
      const DEC = kst('2026-12-01T00:00:00');
      const FEB = kst('2027-02-01T00:00:00');
      const old = { revokedAt: JUL, revokedBy: grantedBy, revokeReason: '잘못 줌' };
      await tx.insert(shopFeeGrades).values([
        excellent(JUL, AUG), // 첫 매물이 게시된 때에 끝났다
        { ...excellent(JUL, FEB), ...old }, // 운영자가 거뒀다
        excellent(AUG, DEC), // 살아 있다
        excellent(DEC, FEB), // 다음 것을 미리 줬다
      ]);

      await grant(tx);

      const rows = await gradesOf(tx, shop);
      const shown = (row: (typeof rows)[number]) => ({
        grade: row.grade,
        startsAt: row.startsAt,
        endsAt: row.endsAt,
        revokedAt: row.revokedAt,
        revokedBy: row.revokedBy,
        revokeReason: row.revokeReason,
      });
      const replaced = { revokedAt: NOW, revokedBy: null, revokeReason: PARTNER_REPLACED_REASON };
      const untouched = { revokedAt: null, revokedBy: null, revokeReason: null };
      expect(rows.map(shown)).toHaveLength(5);
      expect(rows.map(shown)).toEqual(
        expect.arrayContaining([
          { grade: 'excellent', startsAt: JUL, endsAt: AUG, ...untouched },
          { grade: 'excellent', startsAt: JUL, endsAt: FEB, ...old },
          { grade: 'excellent', startsAt: AUG, endsAt: DEC, ...replaced },
          { grade: 'excellent', startsAt: DEC, endsAt: FEB, ...replaced },
          { grade: 'partner', startsAt: AUG, endsAt: null, ...untouched },
        ]),
      );
    });
  });

  it('승인되지 않은 샵은 기다렸다가 승인되면 준다. 기간이 끝난 뒤에 승인돼도 게시한 때로 본다', async () => {
    await withRollback(async (tx) => {
      const shop = await newShop(tx, { status: 'pending' });
      await addSlot(tx, shop, AUG);
      await grant(tx);
      expect(await gradesOf(tx, shop)).toEqual([]);

      await tx.update(shops).set({ status: 'approved' }).where(eq(shops.id, shop.shopId));
      await grant(tx);
      expect(await gradesOf(tx, shop)).toEqual([partnerFrom(AUG)]);
    });
  });

  it('한 샵을 기록하지 못해도 나머지 샵은 기록하고 실패한 수를 준다. 다음에 돌 때 그 샵을 다시 한다', async () => {
    await withRollback(async (tx) => {
      // 먼저 있던 샵을 비워서 이 테스트가 만든 두 샵만 남긴다
      await grant(tx);
      const first = await newShop(tx, { createdAt: kst('2026-06-01T00:00:00') });
      await addSlot(tx, first, AUG);
      const second = await newShop(tx, { createdAt: kst('2026-06-02T00:00:00') });
      await addSlot(tx, second, AUG);

      let calls = 0;
      const failsOnce = {
        select: tx.select.bind(tx),
        transaction: (run: Parameters<TestTx['transaction']>[0]) => {
          calls += 1;
          if (calls === 1) throw new Error('connection lost');
          return tx.transaction(run);
        },
      } as unknown as Db;
      expect(await grantDuePartners(failsOnce, NOW, LAUNCH)).toEqual({ granted: 1, failed: 1 });
      expect(await gradesOf(tx, first)).toEqual([]);
      expect(await gradesOf(tx, second)).toEqual([partnerFrom(AUG)]);
      expect(console.error).toHaveBeenCalledExactlyOnceWith(
        '[fee-grades] 파트너 기록 실패:',
        first.shopId,
        'Error',
      );

      expect(await grant(tx)).toEqual({ granted: 1, failed: 0 });
      expect(await gradesOf(tx, first)).toEqual([partnerFrom(AUG)]);
    });
  });
});
