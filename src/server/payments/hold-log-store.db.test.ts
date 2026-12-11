// 홀딩 기록(X-305, hold-log-store.ts)을 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// 한 시술 매물의 [예약하기]·그만둠을 본다. 시간대 홀딩은 slot-windows/hold-store.db.test.ts, 결제로 끝남은 confirm-store.db.test.ts가 본다.

import { asc, eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { slotHoldLogs, slots } from '@/db/schema';

import { createTestCustomer, createTestShop, testSlot } from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../tests/db/test-db';
import { recordHoldEnd, recordHoldStart } from './hold-log-store';
import { acquireHold, releaseMyHold } from './hold-store';

/** testSlot은 2026-11-01(한국 시간) 매물이고 10/30에 게시된다. 이 시각에는 10시 이후 매물이 게시중이다 */
const NOW = new Date('2026-11-01T09:00:00+09:00');
const MINUTE = 60 * 1000;
const at = (minutes: number) => new Date(NOW.getTime() + minutes * MINUTE);

/** 승인 샵의 10:00~11:00 게시중 매물과 고객 둘 */
async function setup(tx: TestTx) {
  const shop = await createTestShop(tx, { status: 'approved' });
  const me = await createTestCustomer(tx);
  const other = await createTestCustomer(tx);
  const [slot] = await tx
    .insert(slots)
    .values(testSlot(shop, '10:00', '11:00'))
    .returning({ id: slots.id });
  return { slotId: slot.id, me: me.customerId, other: other.customerId };
}

/** 이 매물의 홀딩 기록(시작 순서) */
async function logsOf(tx: TestTx, slotId: string) {
  return tx
    .select({
      windowId: slotHoldLogs.windowId,
      startedAt: slotHoldLogs.startedAt,
      expiresAt: slotHoldLogs.expiresAt,
      endedAt: slotHoldLogs.endedAt,
      endReason: slotHoldLogs.endReason,
    })
    .from(slotHoldLogs)
    .where(eq(slotHoldLogs.slotId, slotId))
    .orderBy(asc(slotHoldLogs.startedAt));
}

const open = (startedAt: Date) => ({
  windowId: null,
  startedAt,
  expiresAt: new Date(startedAt.getTime() + 10 * MINUTE),
  endedAt: null,
  endReason: null,
});

describeDb('홀딩 기록 (X-305, 실제 DB)', () => {
  afterAll(closeTestDb);

  it('[예약하기]로 홀딩하면 시작 시각·끝 시각으로 한 줄을 남기고, 같은 매물을 다시 눌러도 줄을 더하지 않는다', async () => {
    await withRollback(async (tx) => {
      const { slotId, me, other } = await setup(tx);
      expect((await acquireHold(tx, { slotId, customerId: me, now: NOW })).ok).toBe(true);
      expect(await logsOf(tx, slotId)).toEqual([open(NOW)]);

      // 같은 매물 다시 누르기, 다른 고객이 막힌 것은 홀딩이 아니다
      expect((await acquireHold(tx, { slotId, customerId: me, now: at(3) })).ok).toBe(true);
      expect((await acquireHold(tx, { slotId, customerId: other, now: at(3) })).ok).toBe(false);
      expect(await logsOf(tx, slotId)).toEqual([open(NOW)]);
    });
  });

  it('그만두면(풀기) 그 줄에 그만둔 시각과 released를 채우고, 남의 풀기는 기록을 건드리지 않는다', async () => {
    await withRollback(async (tx) => {
      const { slotId, me, other } = await setup(tx);
      await acquireHold(tx, { slotId, customerId: me, now: NOW });

      expect(await releaseMyHold(tx, { slotId, customerId: other, now: at(2) })).toBe(false);
      expect(await logsOf(tx, slotId)).toEqual([open(NOW)]);
      expect(await releaseMyHold(tx, { slotId, customerId: me, now: at(4) })).toBe(true);
      expect(await logsOf(tx, slotId)).toEqual([
        { ...open(NOW), endedAt: at(4), endReason: 'released' },
      ]);
    });
  });

  it('시간이 지난 뒤 푼 홀딩은 시간 끝으로 남기고(줄을 고치지 않음), 다른 고객이 다시 잡은 홀딩은 새 줄로 남긴다', async () => {
    await withRollback(async (tx) => {
      const { slotId, me, other } = await setup(tx);
      await acquireHold(tx, { slotId, customerId: me, now: NOW });
      // 끝 시각과 같으면 이미 끝난 홀딩이다(HOLD-04)
      expect(await releaseMyHold(tx, { slotId, customerId: me, now: at(10) })).toBe(true);
      expect(await logsOf(tx, slotId)).toEqual([open(NOW)]);

      expect((await acquireHold(tx, { slotId, customerId: other, now: at(12) })).ok).toBe(true);
      expect(await releaseMyHold(tx, { slotId, customerId: other, now: at(15) })).toBe(true);
      expect(await logsOf(tx, slotId)).toEqual([
        open(NOW),
        { ...open(at(12)), endedAt: at(15), endReason: 'released' },
      ]);
    });
  });

  it('끝 기록은 그 매물의 가장 최근 끝나지 않은 줄 하나만 채우고, 끝난 줄은 다시 채우지 않는다', async () => {
    await withRollback(async (tx) => {
      const { slotId } = await setup(tx);
      for (const startedAt of [NOW, at(12)]) {
        await recordHoldStart(tx, { slotId, windowId: null, startedAt, expiresAt: at(30) });
      }
      expect(await recordHoldEnd(tx, { slotId, reason: 'paid', now: at(13) })).toBe(true);
      expect(await recordHoldEnd(tx, { slotId, reason: 'released', now: at(14) })).toBe(true);
      expect(await recordHoldEnd(tx, { slotId, reason: 'released', now: at(15) })).toBe(false);
      const rows = await logsOf(tx, slotId);
      expect(rows.map((row) => [row.endedAt, row.endReason])).toEqual([
        [at(14), 'released'],
        [at(13), 'paid'],
      ]);
    });
  });
});
