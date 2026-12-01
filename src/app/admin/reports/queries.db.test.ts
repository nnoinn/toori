// 운영자 신고 화면(A-111)의 대상별 묶음과 처리를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// 기댓값의 근거: docs/stage3-spec.md A-111(대상·사유·신고 수·처리 상태), #616(대상별로 묶고, 처리하면 그 대상의 확인 중 신고를
// 모두 같은 상태로, 그 뒤 새 신고는 다시 확인 중)

import { afterAll, expect, it } from 'vitest';

import { reports, slots } from '@/db/schema';
import { markReportsHandled } from '@/server/reports/admin-store';
import { insertSlotWindows } from '@/server/slot-windows/store';

import {
  createTestCustomer,
  createTestShop,
  createTestUser,
  testSlot,
} from '../../../../tests/db/fixtures';
import { closeTestDb, describeDb, withRollback } from '../../../../tests/db/test-db';
import {
  countOpenReports,
  countReportTargets,
  selectReportItems,
  selectReportTargets,
} from './queries';

const at = (hm: string) => new Date(`2026-11-01T${hm}:00+09:00`);
const NOW = at('12:00');

describeDb('운영자 신고 목록·처리 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('신고를 대상마다 묶어 사유·사람 수·상태를 세고, 처리하면 그 대상의 확인 중 신고만 바뀌며 새 신고는 다시 올라온다', async () => {
    await withRollback(async (tx) => {
      const before = {
        open: await countReportTargets(tx, 'open'),
        all: await countReportTargets(tx, 'all'),
        card: await countOpenReports(tx),
      };
      const shop = await createTestShop(tx, { status: 'approved', name: '신고 테스트 헤어' });
      const [c1, c2, c3] = [
        await createTestCustomer(tx),
        await createTestCustomer(tx),
        await createTestCustomer(tx),
      ];
      const admin = await createTestUser(tx);
      const [slot] = await tx
        .insert(slots)
        .values(testSlot(shop, '19:00', '20:00'))
        .returning({ id: slots.id });
      const [window] = await insertSlotWindows(tx, {
        shopId: shop.shopId,
        createdBy: shop.createdBy,
        newCustomerOnly: false,
        windows: [
          { start: at('13:00'), end: at('18:00'), publishAt: at('08:00'), status: 'published' },
        ],
        menus: [
          {
            menuId: shop.menuId,
            serviceType: 'cut',
            menuName: '커트',
            menuDescription: null,
            listPrice: 20_000,
            durationMinutes: 60,
            discountRate: 30,
            salePrice: 14_000,
          },
        ],
      });
      const report = (
        customerId: string,
        target: { slotId?: string; windowId?: string },
        reason: 'fake_info' | 'other' | 'offensive',
        createdAt: Date,
      ) =>
        tx.insert(reports).values({
          customerId,
          shopId: shop.shopId,
          slotId: target.slotId ?? null,
          windowId: target.windowId ?? null,
          reason,
          memo: reason === 'other' ? '사진이 다른 샵이에요' : null,
          createdAt,
        });
      await report(c1.customerId, { slotId: slot.id }, 'fake_info', at('09:00'));
      await report(c2.customerId, { slotId: slot.id }, 'other', at('10:00'));
      await report(c1.customerId, { windowId: window.id }, 'offensive', at('09:30'));
      await report(c1.customerId, {}, 'fake_info', at('08:00'));

      const mine = async (tab: 'open' | 'all') => {
        const total = await countReportTargets(tx, tab);
        const page = await selectReportTargets(tx, { tab, page: 1, total });
        return page.rows.filter((row) => row.shopId === shop.shopId);
      };
      const opened = await mine('open');
      // 최근 신고 순: 매물(10:00) → 시간대(09:30) → 샵(08:00). 샵 신고는 매물·시간대가 빈 줄로 따로 묶인다
      expect(opened.map((row) => [row.slotId, row.windowId])).toEqual([
        [slot.id, null],
        [null, window.id],
        [null, null],
      ]);
      expect(opened[0]).toMatchObject({
        shopName: '신고 테스트 헤어',
        menuName: '커트',
        slotStartAt: at('19:00'),
        openCount: 2,
        actionedCount: 0,
        dismissedCount: 0,
        reporterCount: 2,
        latestAt: at('10:00'),
      });
      expect([...opened[0].openReasons].sort()).toEqual(['fake_info', 'other']);
      expect(opened[1]).toMatchObject({ windowStartAt: at('13:00'), openCount: 1 });
      expect(await countReportTargets(tx, 'open')).toBe(before.open + 3);
      expect(await countOpenReports(tx)).toEqual({
        targets: before.card.targets + 3,
        reports: before.card.reports + 4,
      });

      // 신고 하나하나: 그 대상의 신고만, 최근 순(메모 포함)
      const items = await selectReportItems(tx, opened);
      expect(items.map((item) => [item.slotId, item.windowId, item.reason, item.memo])).toEqual([
        [slot.id, null, 'other', '사진이 다른 샵이에요'],
        [null, window.id, 'offensive', null],
        [slot.id, null, 'fake_info', null],
        [null, null, 'fake_info', null],
      ]);

      // 샵 신고를 처리해도 같은 샵의 매물·시간대 신고는 그대로다
      expect(
        await markReportsHandled(tx, {
          target: { kind: 'shop', id: shop.shopId },
          outcome: 'dismissed',
          adminId: admin,
          now: NOW,
        }),
      ).toBe(1);
      // 매물 처리: 그 매물의 확인 중 신고 2건이 모두 바뀌고, 두 번째는 바꿀 것이 없다
      const handleSlot = () =>
        markReportsHandled(tx, {
          target: { kind: 'slot', id: slot.id },
          outcome: 'actioned',
          adminId: admin,
          now: NOW,
        });
      expect(await handleSlot()).toBe(2);
      expect(await handleSlot()).toBe(0);

      expect((await mine('open')).map((row) => row.windowId)).toEqual([window.id]);
      const all = await mine('all');
      expect(
        all.map((row) => [row.slotId, row.openCount, row.actionedCount, row.dismissedCount]),
      ).toEqual([
        [slot.id, 0, 2, 0],
        [null, 1, 0, 0],
        [null, 0, 0, 1],
      ]);
      expect(await countReportTargets(tx, 'all')).toBe(before.all + 3);

      // 처리한 뒤 다른 고객이 새로 신고하면 그 매물은 다시 확인 중으로 올라온다
      await report(c3.customerId, { slotId: slot.id }, 'fake_info', at('11:00'));
      const reopened = await mine('open');
      expect(reopened[0]).toMatchObject({ slotId: slot.id, openCount: 1, actionedCount: 2 });
      expect(reopened[0].openReasons).toEqual(['fake_info']);
    });
  });
});
