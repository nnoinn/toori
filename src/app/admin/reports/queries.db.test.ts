// 운영자 신고 화면(A-111)의 대상별 묶음과 처리를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// 기댓값의 근거: docs/stage3-spec.md A-111(대상·사유·신고 수·처리 상태), #616(대상별로 묶고, 처리하면 그 대상의 확인 중 신고를
// 모두 같은 상태로, 그 뒤 새 신고는 다시 확인 중), docs/manual-check.md 79번(지금 상태를 보여 주고 오류가 나지 않는다)

import { and, eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { reports, shops, slots, slotWindows } from '@/db/schema';
import { countOpenReportsOf, markReportsHandled } from '@/server/reports/admin-store';
import { reportTargetIs } from '@/server/reports/store';
import { insertSlotWindows } from '@/server/slot-windows/store';

import {
  createManyTestReservations,
  createTestCustomer,
  createTestShop,
  createTestUser,
  testSlot,
} from '../../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../../tests/db/test-db';
import { ADMIN_PAGE_SIZE } from '../lookup';
import { selectSlotDetail } from '../reservations/queries';
import { selectAdminWindowDetail } from '../reservations/window-queries';
import { selectShopForReview } from '../shops/queries';
import type { ReportSortColumn } from './format';
import {
  countOpenReports,
  countReportTargets,
  selectReportItems,
  selectReportTargets,
} from './queries';

const at = (hm: string) => new Date(`2026-11-01T${hm}:00+09:00`);
const NOW = at('12:00');

/**
 * 한 샵에 매물 신고 2건(두 고객, 09:00·10:00), 시간대 신고 1건(09:30), 샵 신고 1건(08:00)을 넣는다.
 * 들어가기 전의 탭·카드 수도 같이 돌려준다(DB에 다른 신고가 있어도 늘어난 만큼만 본다)
 */
async function setup(tx: TestTx) {
  const before = {
    open: await countReportTargets(tx, 'open'),
    all: await countReportTargets(tx, 'all'),
    card: await countOpenReports(tx),
  };
  const shop = await createTestShop(tx, { status: 'approved', name: '신고 테스트 헤어' });
  const c1 = await createTestCustomer(tx);
  const c2 = await createTestCustomer(tx);
  const c3 = await createTestCustomer(tx);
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
  type Target = { kind: 'slot' | 'shop'; id: string };
  /** 지금 화면을 열면 그 대상에 보이는 확인 중 신고 */
  const seen = async (target: Target) =>
    (
      await tx
        .select({ id: reports.id })
        .from(reports)
        .where(and(reportTargetIs(target), eq(reports.status, 'open')))
    ).map(({ id }) => id);
  /** 본 신고(비우면 지금 보이는 것 모두)를 처리한다 */
  const handle = async (
    target: Target,
    outcome: 'actioned' | 'dismissed',
    reportIds?: readonly string[],
  ) =>
    markReportsHandled(tx, {
      target,
      reportIds: reportIds ?? (await seen(target)),
      outcome,
      adminId: admin,
      now: NOW,
    });
  return { before, shop, slot, window, c3, report, mine, seen, handle };
}

describeDb('운영자 신고 목록·처리 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('신고를 대상마다 한 줄로 묶어 최근 신고 순으로 사유·사람 수·상태를 세고, 신고 하나하나를 최근 순으로 읽는다', async () => {
    await withRollback(async (tx) => {
      const { before, slot, window, mine } = await setup(tx);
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

      const items = await selectReportItems(tx, opened);
      expect(items.map((item) => [item.slotId, item.windowId, item.reason, item.memo])).toEqual([
        [slot.id, null, 'other', '사진이 다른 샵이에요'],
        [null, window.id, 'offensive', null],
        [slot.id, null, 'fake_info', null],
        [null, null, 'fake_info', null],
      ]);
    });
  });

  it('샵 이름과 메뉴(시간대 매물은 담긴 서비스)로 찾고, 탭마다 맞는 대상 수를 센다(#1075)', async () => {
    await withRollback(async (tx) => {
      const { shop, slot, window, handle } = await setup(tx);
      const key = crypto.randomUUID().slice(0, 8);
      await tx
        .update(shops)
        .set({ name: `신고 받은 ${key}` })
        .where(eq(shops.id, shop.shopId));
      const found = async (query: string, tab: 'open' | 'all' = 'open') => {
        const total = await countReportTargets(tx, tab, { query });
        const { rows } = await selectReportTargets(tx, { tab, query, page: 1, total });
        expect(rows, query).toHaveLength(total);
        return rows.map((row) => row.slotId ?? row.windowId ?? row.shopId);
      };
      expect(await found(`신고받은${key}`)).toEqual([slot.id, window.id, shop.shopId]);
      // 메뉴까지 적으면 그 메뉴의 매물과 그 서비스가 담긴 시간대만. '컷'은 '커트'를 찾는다
      expect(await found(`${key} 컷`)).toEqual([slot.id, window.id]);
      expect(await found(`${key} 염색`)).toEqual([]);

      // 처리한 대상은 확인 중 탭에서 빠지고 모두 탭에는 남는다
      await handle({ kind: 'slot', id: slot.id }, 'dismissed');
      expect(await found(`${key} 커트`)).toEqual([window.id]);
      expect(await found(`${key} 커트`, 'all')).toEqual([slot.id, window.id]);
    });
  });

  it('최근 신고한 날·대상 종류·지역으로 거르고, 최근 신고와 신고한 사람 수로 정렬한다. 탭의 수도 거른 것만 센다(#1075)', async () => {
    await withRollback(async (tx) => {
      const { shop, slot, window, handle } = await setup(tx);
      const key = crypto.randomUUID().slice(0, 8);
      await tx
        .update(shops)
        .set({ name: `신고 거르기 ${key}` })
        .where(eq(shops.id, shop.shopId));
      const other = await createTestShop(tx, {
        status: 'approved',
        name: `다른 샵 ${key}`,
        sigungu: '안산시 상록구',
        sigunguCode: '41271',
      });
      const addShopReport = async (shopId: string, createdAt: string) =>
        tx.insert(reports).values({
          customerId: (await createTestCustomer(tx)).customerId,
          shopId,
          reason: 'fake_info',
          createdAt: new Date(`${createdAt}+09:00`),
        });
      // 다른 샵은 두 사람이 신고했고 최근 신고는 11/2 0시다. 신고한 사람은 샵이 3명으로 가장 많다
      await addShopReport(other.shopId, '2026-10-31T12:00:00');
      await addShopReport(other.shopId, '2026-11-02T00:00:00');
      await addShopReport(shop.shopId, '2026-11-01T06:00:00');
      await addShopReport(shop.shopId, '2026-11-01T07:00:00');

      const names = new Map([
        [slot.id, '매물'],
        [window.id, '시간대'],
        [shop.shopId, '샵'],
        [other.shopId, '다른 샵'],
      ]);
      const read = async (
        search: Omit<Parameters<typeof selectReportTargets>[1], 'tab' | 'page' | 'total'> = {},
        tab: 'open' | 'all' = 'open',
      ) => {
        const total = await countReportTargets(tx, tab, { query: key, ...search });
        const { rows } = await selectReportTargets(tx, {
          tab,
          query: key,
          ...search,
          page: 1,
          total,
        });
        expect(rows).toHaveLength(total);
        return rows.map((row) => names.get(row.slotId ?? row.windowId ?? row.shopId)).join(' > ');
      };

      expect(await read()).toBe('다른 샵 > 매물 > 시간대 > 샵');
      expect(await read({ kind: 'slot' })).toBe('매물');
      expect(await read({ kind: 'window' })).toBe('시간대');
      expect(await read({ kind: 'shop' })).toBe('다른 샵 > 샵');
      // 최근 신고한 날(한국 날짜, 둘 다 포함). 예전 신고의 날로는 찾지 않는다
      expect(await read({ from: '2026-11-02' })).toBe('다른 샵');
      expect(await read({ from: '2026-11-01', to: '2026-11-01' })).toBe('매물 > 시간대 > 샵');
      expect(await read({ to: '2026-10-31' })).toBe('');
      expect(await read({ region: '41271' })).toBe('다른 샵');
      expect(await read({ region: '41273' })).toBe('매물 > 시간대 > 샵');
      expect(await read({ kind: 'shop', region: '41273' })).toBe('샵');
      expect(await read({ kind: 'window', region: '41271' })).toBe('');

      const sorted = (column: ReportSortColumn, direction: 'asc' | 'desc') =>
        read({ sort: { column, direction } });
      expect(await sorted('latest', 'desc')).toBe('다른 샵 > 매물 > 시간대 > 샵');
      expect(await sorted('latest', 'asc')).toBe('샵 > 시간대 > 매물 > 다른 샵');
      // 사람 수가 같으면(다른 샵과 매물은 2명) 최근 신고부터
      expect(await sorted('reporters', 'desc')).toBe('샵 > 다른 샵 > 매물 > 시간대');
      expect(await sorted('reporters', 'asc')).toBe('시간대 > 다른 샵 > 매물 > 샵');

      // 처리한 대상은 거르기를 골라도 확인 중 탭에서 빠지고 모두 탭에는 남는다
      await handle({ kind: 'slot', id: slot.id }, 'dismissed');
      expect(await read({ kind: 'slot' })).toBe('');
      expect(await read({ kind: 'slot' }, 'all')).toBe('매물');
      // 신고한 사람 수는 처리한 신고도 센다(처리한 매물도 2명 그대로다)
      expect(await read({ sort: { column: 'reporters', direction: 'desc' } }, 'all')).toBe(
        '샵 > 다른 샵 > 매물 > 시간대',
      );
      // 시간대도 2명이 되고 신고가 가장 최근이면 같은 샵의 매물보다 앞에 온다. 대상 번호로만 정하면 매물이 앞이다
      await tx.insert(reports).values({
        customerId: (await createTestCustomer(tx)).customerId,
        shopId: shop.shopId,
        windowId: window.id,
        reason: 'fake_info',
        createdAt: new Date('2026-11-03T00:00:00+09:00'),
      });
      expect(await read({ sort: { column: 'reporters', direction: 'desc' } }, 'all')).toBe(
        '샵 > 시간대 > 다른 샵 > 매물',
      );
    });
  });

  it('20줄씩 쪽으로 나눠 끝까지 준다. 최근 신고 시각과 사람 수가 모두 같아도 정렬마다 겹치거나 빠지지 않는다(#1010)', async () => {
    await withRollback(async (tx) => {
      const name = `신고 쪽 ${crypto.randomUUID().slice(0, 8)}`;
      const shop = await createTestShop(tx, { status: 'approved', name });
      const { customerId } = await createTestCustomer(tx);
      const count = 2 * ADMIN_PAGE_SIZE + 1;
      const reserved = await createManyTestReservations(tx, shop, customerId, count);
      await tx.insert(reports).values(
        reserved.map(({ slotId }) => ({
          customerId,
          shopId: shop.shopId,
          slotId,
          reason: 'fake_info',
          createdAt: at('09:00'),
        })),
      );
      const total = await countReportTargets(tx, 'open', { query: name });
      expect(total).toBe(count);
      for (const column of ['latest', 'reporters'] as const) {
        for (const direction of ['asc', 'desc'] as const) {
          const found = [];
          for (const page of [1, 2, 3]) {
            const { rows } = await selectReportTargets(tx, {
              tab: 'open',
              query: name,
              sort: { column, direction },
              page,
              total,
            });
            found.push(...rows.map((row) => row.slotId));
          }
          expect(found, `${column} ${direction}`).toEqual(
            reserved.map((row) => row.slotId).toSorted(),
          );
        }
      }
    });
  });

  it('처리하면 그 대상의 확인 중 신고만 모두 바뀌고(샵 신고를 처리해도 매물·시간대 신고는 그대로), 두 번째는 바꿀 것이 없다', async () => {
    await withRollback(async (tx) => {
      const { shop, slot, handle, mine } = await setup(tx);
      expect(await handle({ kind: 'shop', id: shop.shopId }, 'dismissed')).toBe(1);
      expect(await handle({ kind: 'slot', id: slot.id }, 'actioned')).toBe(2);
      expect(await handle({ kind: 'slot', id: slot.id }, 'actioned')).toBe(0);
      const all = await mine('all');
      expect(
        all.map((row) => [row.slotId, row.openCount, row.actionedCount, row.dismissedCount]),
      ).toEqual([
        [slot.id, 0, 2, 0],
        [null, 1, 0, 0],
        [null, 0, 0, 1],
      ]);
    });
  });

  it('확인 중 탭은 확인 중 신고가 남은 대상만 보이고, 처리한 뒤 새 신고가 들어오면 다시 올라온다', async () => {
    await withRollback(async (tx) => {
      const { before, shop, slot, window, c3, report, handle, mine } = await setup(tx);
      await handle({ kind: 'shop', id: shop.shopId }, 'dismissed');
      await handle({ kind: 'slot', id: slot.id }, 'actioned');

      expect((await mine('open')).map((row) => row.windowId)).toEqual([window.id]);
      expect(await countReportTargets(tx, 'open')).toBe(before.open + 1);
      expect(await countReportTargets(tx, 'all')).toBe(before.all + 3);

      await report(c3.customerId, { slotId: slot.id }, 'fake_info', at('11:00'));
      const reopened = await mine('open');
      expect(reopened.map((row) => row.slotId)).toEqual([slot.id, null]);
      expect(reopened[0]).toMatchObject({ openCount: 1, actionedCount: 2 });
      expect(reopened[0].openReasons).toEqual(['fake_info']);
    });
  });

  it('화면을 연 뒤에 들어온 신고와 다른 대상의 신고는 번호를 넘겨도 그대로 두고, 본 신고만 처리한다', async () => {
    await withRollback(async (tx) => {
      const { shop, slot, c3, report, mine, seen, handle } = await setup(tx);
      const target = { kind: 'slot', id: slot.id } as const;
      const opened = await seen(target);
      expect(opened).toHaveLength(2);
      const shopReports = await seen({ kind: 'shop', id: shop.shopId });

      // 운영자가 화면을 열어 둔 사이에 새 신고가 들어온다
      await report(c3.customerId, { slotId: slot.id }, 'offensive', at('11:30'));
      expect(await handle(target, 'dismissed', [...opened, ...shopReports])).toBe(2);
      expect(await countOpenReportsOf(tx, target)).toBe(1);
      expect(await countOpenReportsOf(tx, { kind: 'shop', id: shop.shopId })).toBe(1);
      const [row] = await mine('open');
      expect(row).toMatchObject({
        slotId: slot.id,
        openCount: 1,
        dismissedCount: 2,
        openReasons: ['offensive'],
      });

      // 먼저 연 화면에서 한 번 더 누르면 바꿀 것이 없다
      expect(await handle(target, 'actioned', opened)).toBe(0);
    });
  });

  it('매물·시간대가 마감되고 샵이 탈퇴한 뒤에도 신고가 그대로 보이고, 대상 화면은 지금 상태를 읽는다(점검 79번)', async () => {
    await withRollback(async (tx) => {
      const { shop, slot, window, mine, handle } = await setup(tx);
      const closed = { closedAt: NOW, closeReason: 'account_withdrawal' } as const;
      await tx
        .update(slots)
        .set({ status: 'closed', ...closed })
        .where(eq(slots.id, slot.id));
      await tx
        .update(slotWindows)
        .set({ status: 'closed', ...closed })
        .where(eq(slotWindows.id, window.id));
      await tx.update(shops).set({ status: 'withdrawn' }).where(eq(shops.id, shop.shopId));

      const rows = await mine('open');
      expect(rows.map((row) => [row.slotId, row.windowId, row.shopName])).toEqual([
        [slot.id, null, '신고 테스트 헤어'],
        [null, window.id, '신고 테스트 헤어'],
        [null, null, '신고 테스트 헤어'],
      ]);
      expect(await selectReportItems(tx, rows)).toHaveLength(4);
      expect(await selectSlotDetail(tx, slot.id)).toMatchObject({
        status: 'closed',
        closeReason: 'account_withdrawal',
      });
      expect(await selectAdminWindowDetail(tx, { windowId: window.id, now: NOW })).toMatchObject({
        state: 'closed',
        closeReason: 'account_withdrawal',
      });
      expect(await selectShopForReview(tx, shop.shopId)).toMatchObject({ status: 'withdrawn' });
      expect(await handle({ kind: 'slot', id: slot.id }, 'dismissed')).toBe(2);
    });
  });
});
