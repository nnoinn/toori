// 신고하기(C-311) 저장·조회를 실제 DB로 본다. TEST_DATABASE_URL이 있을 때만 돈다(PR 자동 검사).
// 표 reports는 #616·#673(마이그레이션 0025)이 만든다. 같은 고객은 같은 대상을 한 번만 신고한다(부분 unique)

import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { reports, slots, slotWindows } from '@/db/schema';

import {
  createTestCustomer,
  createTestReservation,
  createTestShop,
  testSlot,
  type TestShop,
} from '../../../../../../tests/db/fixtures';
import {
  closeTestDb,
  describeDb,
  type TestTx,
  withRollback,
} from '../../../../../../tests/db/test-db';
import type { ReportTarget } from './report-rules';
import { hasReported, insertReport } from './report-store';

afterAll(closeTestDb);

/** 매물(11/1)은 모두 게시 시각(10/30) 뒤, 시작 전 */
const NOW = new Date('2026-10-31T09:00:00+09:00');

/**
 * 한 시술 매물(11/1, 기본 게시중). 같은 샵의 열린 매물·시간대끼리는 시간이 겹칠 수 없어서(S-209) 시각을 따로 준다
 */
async function insertSlot(
  tx: TestTx,
  shop: TestShop,
  [start, end]: [string, string],
  extra: Partial<typeof slots.$inferInsert> = {},
) {
  const [slot] = await tx
    .insert(slots)
    .values(testSlot(shop, start, end, extra))
    .returning();
  return slot;
}

/** 시간대 매물 하나(11/1, 기본 게시중). 시각은 'HH:MM' */
async function insertWindow(
  tx: TestTx,
  shop: TestShop,
  [start, end]: [string, string],
  extra: Partial<typeof slotWindows.$inferInsert> = {},
) {
  const [window] = await tx
    .insert(slotWindows)
    .values({
      shopId: shop.shopId,
      startAt: new Date(`2026-11-01T${start}:00+09:00`),
      endAt: new Date(`2026-11-01T${end}:00+09:00`),
      publishAt: new Date('2026-10-30T14:00:00+09:00'),
      status: 'published',
      createdBy: shop.createdBy,
      ...extra,
    })
    .returning();
  return window;
}

/** 게시 시각이 아직 오지 않은 게시예정(NOW 뒤) */
const NOT_YET = { status: 'scheduled', publishAt: new Date('2026-10-31T10:00:00+09:00') } as const;

/** 이 고객의 신고 줄(대상·사유·메모) */
async function reportsOf(tx: TestTx, customerId: string) {
  return tx
    .select({
      shopId: reports.shopId,
      slotId: reports.slotId,
      windowId: reports.windowId,
      reason: reports.reason,
      memo: reports.memo,
      status: reports.status,
    })
    .from(reports)
    .where(eq(reports.customerId, customerId));
}

const report = (customerId: string, target: ReportTarget, memo: string | null = null) => ({
  customerId,
  target,
  reason: 'fake_info' as const,
  memo,
  now: NOW,
});

describeDb('신고 저장·조회 (C-311, 실제 DB)', () => {
  it('매물·시간대·샵 신고를 남기고, 매물·시간대 신고에도 그 샵을 채운다. 신고했는지는 대상마다 따로 본다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const { customerId } = await createTestCustomer(tx);
      const slot = await insertSlot(tx, shop, ['10:00', '11:00']);
      const window = await insertWindow(tx, shop, ['14:00', '18:00']);
      const slotTarget: ReportTarget = { kind: 'slot', id: slot.id };
      const windowTarget: ReportTarget = { kind: 'window', id: window.id };
      const shopTarget: ReportTarget = { kind: 'shop', id: shop.shopId };

      expect(await hasReported(tx, customerId, slotTarget)).toBe(false);
      const saved = await insertReport(
        tx,
        report(customerId, slotTarget, '사진과 다른 매장이에요'),
      );
      expect(saved).toMatchObject({ ok: true });
      // 매물을 신고해도 그 샵·시간대를 신고한 것은 아니다
      expect(await hasReported(tx, customerId, slotTarget)).toBe(true);
      expect(await hasReported(tx, customerId, shopTarget)).toBe(false);
      expect(await hasReported(tx, customerId, windowTarget)).toBe(false);

      expect(await insertReport(tx, report(customerId, windowTarget))).toMatchObject({ ok: true });
      expect(await insertReport(tx, report(customerId, shopTarget))).toMatchObject({ ok: true });
      expect(await hasReported(tx, customerId, windowTarget)).toBe(true);
      expect(await hasReported(tx, customerId, shopTarget)).toBe(true);

      const rows = await reportsOf(tx, customerId);
      expect(rows).toHaveLength(3);
      expect(rows).toEqual(
        expect.arrayContaining([
          {
            shopId: shop.shopId,
            slotId: slot.id,
            windowId: null,
            reason: 'fake_info',
            memo: '사진과 다른 매장이에요',
            status: 'open',
          },
          {
            shopId: shop.shopId,
            slotId: null,
            windowId: window.id,
            reason: 'fake_info',
            memo: null,
            status: 'open',
          },
          {
            shopId: shop.shopId,
            slotId: null,
            windowId: null,
            reason: 'fake_info',
            memo: null,
            status: 'open',
          },
        ]),
      );
    });
  });

  it('같은 고객은 같은 대상을 한 번만 신고하고(다른 사유여도), 다른 고객은 같은 대상을 신고할 수 있다. 신고했는지는 내 것만 본다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const me = await createTestCustomer(tx);
      const other = await createTestCustomer(tx);
      const slot = await insertSlot(tx, shop, ['10:00', '11:00']);
      const window = await insertWindow(tx, shop, ['14:00', '18:00']);
      const targets: ReportTarget[] = [
        { kind: 'slot', id: slot.id },
        { kind: 'window', id: window.id },
        { kind: 'shop', id: shop.shopId },
      ];

      for (const target of targets) {
        expect(await insertReport(tx, report(me.customerId, target))).toMatchObject({ ok: true });
        expect(
          await insertReport(tx, {
            ...report(me.customerId, target, '한 번 더'),
            reason: 'price_inflation',
          }),
        ).toEqual({ ok: false, code: 'ALREADY_REPORTED' });
        // 다른 고객은 아직 신고하지 않았다
        expect(await hasReported(tx, other.customerId, target)).toBe(false);
        expect(await insertReport(tx, report(other.customerId, target))).toMatchObject({
          ok: true,
        });
      }
      expect(await reportsOf(tx, me.customerId)).toHaveLength(3);
      expect(await reportsOf(tx, other.customerId)).toHaveLength(3);
      // 다시 신고하려던 메모·사유는 남지 않았다
      expect((await reportsOf(tx, me.customerId)).map((row) => row.memo)).toEqual([
        null,
        null,
        null,
      ]);
    });
  });

  it('신고할 수 없는 대상(없음, 승인되지 않은 샵, 게시 전, 그 샵 이력이 있는 고객의 신규 고객 전용)은 남기지 않는다', async () => {
    await withRollback(async (tx) => {
      const approved = await createTestShop(tx, { status: 'approved' });
      const pending = await createTestShop(tx, { status: 'pending' });
      const { customerId } = await createTestCustomer(tx);
      const unknownId = crypto.randomUUID();
      const notApprovedSlot = await insertSlot(tx, pending, ['10:00', '11:00']);
      const notApprovedWindow = await insertWindow(tx, pending, ['14:00', '18:00']);
      // 게시 전: 게시예정이고 게시 시각이 아직 오지 않았다
      const scheduledSlot = await insertSlot(tx, approved, ['10:00', '11:00'], NOT_YET);
      const scheduledWindow = await insertWindow(tx, approved, ['14:00', '16:00'], NOT_YET);
      // 이 고객은 승인된 샵 이력(이용 완료)이 있어서 그 샵의 신규 고객 전용 매물·시간대가 보이지 않는다
      await createTestReservation(tx, approved, customerId, '08:00', '09:00', 'completed');
      const newOnlySlot = await insertSlot(tx, approved, ['11:00', '12:00'], {
        newCustomerOnly: true,
      });
      const newOnlyWindow = await insertWindow(tx, approved, ['16:00', '18:00'], {
        newCustomerOnly: true,
      });

      const blocked: ReportTarget[] = [
        { kind: 'slot', id: unknownId },
        { kind: 'window', id: unknownId },
        { kind: 'shop', id: unknownId },
        { kind: 'slot', id: notApprovedSlot.id },
        { kind: 'window', id: notApprovedWindow.id },
        { kind: 'shop', id: pending.shopId },
        { kind: 'slot', id: scheduledSlot.id },
        { kind: 'window', id: scheduledWindow.id },
        { kind: 'slot', id: newOnlySlot.id },
        { kind: 'window', id: newOnlyWindow.id },
      ];
      for (const target of blocked) {
        expect(await insertReport(tx, report(customerId, target)), target.kind).toEqual({
          ok: false,
          code: 'TARGET_NOT_FOUND',
        });
      }
      expect(await reportsOf(tx, customerId)).toEqual([]);

      // 이력이 없는 고객에게는 신규 고객 전용도 보여서 신고할 수 있다
      const stranger = await createTestCustomer(tx);
      expect(
        await insertReport(tx, report(stranger.customerId, { kind: 'slot', id: newOnlySlot.id })),
      ).toMatchObject({ ok: true });
      expect(
        await insertReport(
          tx,
          report(stranger.customerId, { kind: 'window', id: newOnlyWindow.id }),
        ),
      ).toMatchObject({ ok: true });
    });
  });

  it('게시 시각이 지난 게시예정, 예약됨·완료 매물도 상세가 보이니 신고할 수 있다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const { customerId } = await createTestCustomer(tx);
      const booker = await createTestCustomer(tx);
      // 저장된 상태가 게시예정이어도 게시 시각(10/30)이 지났으면 고객에게 보인다
      const publishedLate = await insertSlot(tx, shop, ['10:00', '11:00'], { status: 'scheduled' });
      const { slot: reserved } = await createTestReservation(
        tx,
        shop,
        booker.customerId,
        '12:00',
        '13:00',
        'confirmed',
      );
      const { slot: completed } = await createTestReservation(
        tx,
        shop,
        booker.customerId,
        '14:00',
        '15:00',
        'completed',
      );
      for (const slot of [publishedLate, reserved, completed]) {
        expect(
          await insertReport(tx, report(customerId, { kind: 'slot', id: slot.id })),
        ).toMatchObject({ ok: true });
      }
      expect(await reportsOf(tx, customerId)).toHaveLength(3);
    });
  });
});
