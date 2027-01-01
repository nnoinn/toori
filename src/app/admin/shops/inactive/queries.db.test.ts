// 활동이 줄어든 샵(A-112)을 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// 14일 경계, 하나짜리 매물·시간대 매물(칸은 세지 않음), 매물이 없으면 승인 시각, 승인된 샵만·게시 멈춘 샵 빼기,
// 첫 화면 카드는 최근 [연락함]을 세지 않는 것, 목록의 마지막 대상 알림·[연락함]을 본다.
// 테스트 DB에는 다른 샵도 있어서 이 테스트가 만든 샵만 골라 본다.
// 기댓값의 근거: docs/stage3-spec.md A-112(2주 넘게 새 매물이 없는 승인된 샵, 마지막 매물 날짜), 12/14 계획(🟡 게시 멈춘 샵 빼기, 연락한 지 2주 안이면 카드에서 빼기)

import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { adminActions, adminProfiles, shops, slots, slotWindows } from '@/db/schema';
import { PUBLISH_PAUSE_CODES } from '@/server/policy/admin-notice';

import {
  createTestShop,
  createTestUser,
  type TestShop,
  testSlot,
} from '../../../../../tests/db/fixtures';
import {
  closeTestDb,
  describeDb,
  type TestTx,
  withRollback,
} from '../../../../../tests/db/test-db';
import type { ListSort } from '../../list-sort';
import { ADMIN_PAGE_SIZE } from '../../lookup';
import type { InactiveSortColumn } from './format';
import { selectInactiveShops, selectInactiveShopsForHome } from './queries';

const NOW = new Date('2026-12-14T05:00:00Z');
const daysAgo = (days: number, extraMs = 0) =>
  new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000 + extraMs);
const LIMIT = 10_000;

async function approvedShop(
  tx: TestTx,
  name: string,
  reviewedDaysAgo = 60,
  extra: Partial<typeof shops.$inferInsert> = {},
) {
  const reviewedAt = daysAgo(reviewedDaysAgo);
  return createTestShop(tx, { name, status: 'approved', reviewedAt, ...extra });
}

/**
 * 매물 하나를 올린 시각(createdAt)으로 넣는다. 같은 메뉴·같은 시작 시각 매물은 하나만이라(slots_same_menu_start_unique)
 * 한 샵에 두 번 넣으면 시작 시각을 다르게 준다
 */
async function addSlot(
  tx: TestTx,
  shop: TestShop,
  createdAt: Date,
  options: { start?: string; end?: string; windowId?: string } = {},
) {
  const { start = '10:00', end = '11:00', windowId } = options;
  await tx.insert(slots).values(testSlot(shop, start, end, { createdAt, windowId }));
}

async function addWindow(tx: TestTx, shop: TestShop, createdAt: Date) {
  const [window] = await tx
    .insert(slotWindows)
    .values({
      shopId: shop.shopId,
      startAt: new Date('2026-11-01T14:00:00+09:00'),
      endAt: new Date('2026-11-01T17:00:00+09:00'),
      publishAt: new Date('2026-10-30T10:00:00+09:00'),
      status: 'published',
      createdBy: shop.createdBy,
      createdAt,
    })
    .returning({ id: slotWindows.id });
  return window.id;
}

async function ownerIdOf(tx: TestTx, shopId: string) {
  const [row] = await tx.select({ ownerId: shops.ownerId }).from(shops).where(eq(shops.id, shopId));
  return row.ownerId;
}

function only<T extends { shopId: string }>(rows: T[], shopsToKeep: TestShop[]): T[] {
  const ids = new Set(shopsToKeep.map((shop) => shop.shopId));
  return rows.filter((row) => ids.has(row.shopId));
}

/** 목록의 모든 쪽을 차례로 읽는다(테스트 DB에 다른 샵이 있어도 만든 샵을 찾을 수 있게) */
async function everyPage(tx: TestTx, input: Parameters<typeof selectInactiveShops>[2] = {}) {
  const pages = [await selectInactiveShops(tx, NOW, input)];
  while (pages.length < pages[0].pageCount) {
    pages.push(await selectInactiveShops(tx, NOW, { ...input, page: pages.length + 1 }));
  }
  return pages;
}

const everyShop = async (tx: TestTx, input?: Parameters<typeof everyPage>[1]) =>
  (await everyPage(tx, input)).flatMap((page) => page.rows);

/** 눌러서 정렬하는 표 제목마다 오름차순, 내림차순 */
const SORTS = (['since', 'shop'] as const).flatMap((column): ListSort<InactiveSortColumn>[] => [
  { column, direction: 'asc' },
  { column, direction: 'desc' },
]);

describeDb('활동이 줄어든 샵 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('마지막 매물이 14일을 넘긴 샵만 오래된 순으로 주고, 딱 14일은 아직 아니다', async () => {
    await withRollback(async (tx) => {
      const old = await approvedShop(tx, '20일 전 샵');
      const just = await approvedShop(tx, '14일 넘긴 샵');
      const edge = await approvedShop(tx, '딱 14일 샵');
      const recent = await approvedShop(tx, '13일 전 샵');
      await addSlot(tx, old, daysAgo(30));
      await addSlot(tx, old, daysAgo(20), { start: '12:00', end: '13:00' });
      await addSlot(tx, just, daysAgo(14, -1000));
      await addSlot(tx, edge, daysAgo(14));
      await addSlot(tx, recent, daysAgo(13));

      const mine = [old, just, edge, recent];
      const rows = await everyShop(tx);
      expect(only(rows, mine).map((row) => [row.name, row.lastSlotAt, row.since])).toEqual([
        ['20일 전 샵', daysAgo(20), daysAgo(20)],
        ['14일 넘긴 샵', daysAgo(14, -1000), daysAgo(14, -1000)],
      ]);
      const home = await selectInactiveShopsForHome(tx, NOW, LIMIT);
      expect(only(home.shops, mine).map((row) => row.name)).toEqual(['20일 전 샵', '14일 넘긴 샵']);
    });
  });

  it('목록에 있던 샵이 매물이나 시간대 매물을 새로 올리면 목록과 첫 화면 카드에서 빠진다(3-1 71번)', async () => {
    await withRollback(async (tx) => {
      const bySlot = await approvedShop(tx, '매물 올린 샵');
      const byWindow = await approvedShop(tx, '시간대 올린 샵');
      const still = await approvedShop(tx, '그대로인 샵');
      const mine = [bySlot, byWindow, still];
      for (const shop of mine) await addSlot(tx, shop, daysAgo(20));
      const names = async () => {
        const home = await selectInactiveShopsForHome(tx, NOW, LIMIT);
        return [await everyShop(tx), home.shops].map((rows) =>
          only(rows, mine)
            .map((row) => row.name)
            .sort(),
        );
      };
      const all = mine.length;
      expect((await names()).map((list) => list.length)).toEqual([all, all]);

      await addSlot(tx, bySlot, NOW, { start: '12:00', end: '13:00' });
      await addWindow(tx, byWindow, NOW);
      expect(await names()).toEqual([['그대로인 샵'], ['그대로인 샵']]);
    });
  });

  it('시간대 매물을 올린 것도 매물로 세고, 시간대의 칸(예약되며 생긴 매물)은 세지 않는다', async () => {
    await withRollback(async (tx) => {
      const windowRecent = await approvedShop(tx, '최근 시간대 샵');
      await addSlot(tx, windowRecent, daysAgo(20));
      await addWindow(tx, windowRecent, daysAgo(3));
      const cellOnly = await approvedShop(tx, '칸만 최근 샵');
      const windowId = await addWindow(tx, cellOnly, daysAgo(20));
      await addSlot(tx, cellOnly, daysAgo(2), { windowId });

      const rows = await everyShop(tx);
      expect(only(rows, [windowRecent, cellOnly]).map((row) => [row.name, row.lastSlotAt])).toEqual(
        [['칸만 최근 샵', daysAgo(20)]],
      );
    });
  });

  it('매물을 한 번도 올리지 않았으면 승인된 지 14일이 지났을 때 넣고, 마지막 매물은 없다', async () => {
    await withRollback(async (tx) => {
      const never = await approvedShop(tx, '매물 없는 샵', 20);
      const fresh = await approvedShop(tx, '새로 승인된 샵', 5);
      const rows = await everyShop(tx);
      expect(
        only(rows, [never, fresh]).map((row) => [row.name, row.lastSlotAt, row.since]),
      ).toEqual([['매물 없는 샵', null, daysAgo(20)]]);
    });
  });

  it('승인된 샵만 보고, 게시를 멈춘 샵은 뺀다', async () => {
    await withRollback(async (tx) => {
      const approved = await approvedShop(tx, '승인 샵');
      const pending = await createTestShop(tx, { status: 'pending' });
      const rejected = await createTestShop(tx, { status: 'rejected', reviewedAt: daysAgo(60) });
      const withdrawn = await createTestShop(tx, { status: 'withdrawn', reviewedAt: daysAgo(60) });
      const paused = await createTestShop(tx, {
        status: 'approved',
        reviewedAt: daysAgo(60),
        publishPausedAt: daysAgo(30),
        publishPausedReason: '확인 중',
        publishPausedCode: PUBLISH_PAUSE_CODES[0],
      });
      const mine = [approved, pending, rejected, withdrawn, paused];
      for (const shop of mine) await addSlot(tx, shop, daysAgo(40));

      const rows = await everyShop(tx);
      expect(only(rows, mine).map((row) => row.name)).toEqual(['승인 샵']);
    });
  });

  it('첫 화면 카드는 [연락함]을 남긴 지 14일이 안 된 샵을 세지 않고, 목록은 마지막 대상 알림과 [연락함]을 같이 준다', async () => {
    await withRollback(async (tx) => {
      const contacted = await approvedShop(tx, '최근 연락 샵');
      const longAgo = await approvedShop(tx, '오래전 연락 샵');
      const untouched = await approvedShop(tx, '연락 없는 샵');
      const mine = [contacted, longAgo, untouched];
      await addSlot(tx, contacted, daysAgo(40));
      await addSlot(tx, longAgo, daysAgo(30));
      await addSlot(tx, untouched, daysAgo(20));

      const adminId = await createTestUser(tx);
      await tx.insert(adminProfiles).values({ userId: adminId, name: '김운영' });
      const contact = (shop: TestShop, createdAt: Date, memo: string | null) =>
        tx.insert(adminActions).values({
          adminId,
          action: 'shop.contacted',
          targetType: 'shop',
          targetId: shop.shopId,
          memo,
          createdAt,
        });
      await contact(contacted, daysAgo(10), '첫 연락');
      await contact(contacted, daysAgo(3), '전화로 안내');
      await contact(longAgo, daysAgo(20), null);
      // 다른 일로 남긴 기록과 다른 대상 종류는 연락으로 보지 않는다
      await tx.insert(adminActions).values({
        adminId,
        action: 'shop.publish_resume',
        targetType: 'shop',
        targetId: untouched.shopId,
        memo: '다시 열기',
        createdAt: daysAgo(1),
      });
      const notice = async (ownerId: string, createdAt: Date) =>
        tx.insert(adminActions).values({
          adminId,
          action: 'notification.target_send',
          targetType: 'owner',
          targetId: ownerId,
          memo: '원장님, 정보성, 받은 1명: 이번 주 빈 시간을 올려 보세요',
          createdAt,
        });
      const contactedOwner = await ownerIdOf(tx, contacted.shopId);
      await notice(contactedOwner, daysAgo(12));
      await notice(contactedOwner, daysAgo(4));

      const home = await selectInactiveShopsForHome(tx, NOW, LIMIT);
      expect(only(home.shops, mine).map((row) => row.name)).toEqual([
        '오래전 연락 샵',
        '연락 없는 샵',
      ]);

      const rows = await everyShop(tx);
      expect(only(rows, mine).map((row) => [row.name, row.lastNoticeAt, row.lastContact])).toEqual([
        ['최근 연락 샵', daysAgo(4), { at: daysAgo(3), adminName: '김운영', memo: '전화로 안내' }],
        ['오래전 연락 샵', null, { at: daysAgo(20), adminName: '김운영', memo: null }],
        ['연락 없는 샵', null, null],
      ]);
    });
  });

  it('목록은 20곳씩 쪽으로 나눠 끝까지 준다. 멈춘 시각과 이름이 모두 같아도 겹치거나 빠지지 않는다(#1010)', async () => {
    await withRollback(async (tx) => {
      const count = 2 * ADMIN_PAGE_SIZE + 1;
      const made: string[] = [];
      // 테스트 DB의 다른 샵보다 앞에 오게 아주 오래전에 승인된 것으로 만든다
      for (let i = 0; i < count; i += 1) made.push((await approvedShop(tx, '쪽 샵', 3650)).shopId);

      for (const sort of SORTS) {
        const pages = await everyPage(tx, { sort });
        const ids = pages.flatMap((page) => page.rows.map((row) => row.shopId));
        const label = `${sort.column} ${sort.direction}`;
        expect(
          ids.filter((id) => made.includes(id)),
          label,
        ).toEqual(made.toSorted());
        expect(new Set(ids).size, label).toBe(ids.length);
        const { total, pageCount } = pages[0];
        expect(total).toBe(ids.length);
        expect(pageCount).toBe(Math.ceil(total / ADMIN_PAGE_SIZE));
        expect(pages[1]).toMatchObject({ total, page: 2, pageCount });
        expect(pages[1].rows).toHaveLength(ADMIN_PAGE_SIZE);
        // 없는 쪽을 달라고 하면 마지막 쪽이다
        expect(await selectInactiveShops(tx, NOW, { sort, page: pageCount + 1 })).toEqual(
          pages.at(-1),
        );
      }
    });
  });

  it('업종과 지역을 섞어 거르면 모두 맞는 샵만 주고, 샵 이름이나 마지막 매물(없으면 승인된 때)로 정렬한다. 값이 같으면 오래 멈춘 샵, 샵 이름 순서다(#1075)', async () => {
    await withRollback(async (tx) => {
      const sangnok = { sigungu: '안산시 상록구', sigunguCode: '41271' };
      const nail = { category: 'nail_lash' };
      // | | 이름 | 업종 | 지역 | 멈춘 지 |
      const a = await approvedShop(tx, '거르기 다', 40); // 미용실, 단원구, 매물 없이 승인 40일
      const b = await approvedShop(tx, '거르기 가', 60, nail); // 단원구, 20일
      const c = await approvedShop(tx, '거르기 나', 60, sangnok); // 미용실, 30일
      const d = await approvedShop(tx, '거르기 가', 60, { ...nail, ...sangnok }); // 30일
      await addSlot(tx, b, daysAgo(20));
      await addSlot(tx, c, daysAgo(30));
      await addSlot(tx, d, daysAgo(30));
      const ids = { a: a.shopId, b: b.shopId, c: c.shopId, d: d.shopId };
      const read = async (input: Parameters<typeof everyPage>[1]) => {
        const rows = await everyShop(tx, input);
        const [{ total }] = await everyPage(tx, input);
        expect(total).toBe(rows.length);
        return only(rows, [a, b, c, d])
          .map((row) => Object.entries(ids).find(([, id]) => id === row.shopId)?.[0])
          .join('');
      };

      expect(await read({})).toBe('adcb');
      const orders = [];
      for (const sort of SORTS) {
        orders.push(`${sort.column} ${sort.direction} ${await read({ sort })}`);
      }
      expect(orders).toEqual([
        'since asc adcb',
        'since desc bdca',
        'shop asc dbca',
        'shop desc acdb',
      ]);
      expect(await read({ category: 'hair' })).toBe('ac');
      expect(await read({ category: 'nail_lash' })).toBe('db');
      expect(await read({ region: '41271' })).toBe('dc');
      expect(await read({ region: '41273' })).toBe('ab');
      expect(await read({ category: 'hair', region: '41271' })).toBe('c');
    });
  });

  it('첫 화면 카드는 limit곳까지만 주고 전체 수는 따로 센다', async () => {
    await withRollback(async (tx) => {
      const first = await approvedShop(tx, '가장 오래된 샵');
      await addSlot(tx, first, daysAgo(3650));
      const second = await approvedShop(tx, '두 번째로 오래된 샵');
      await addSlot(tx, second, daysAgo(3649));

      const home = await selectInactiveShopsForHome(tx, NOW, 1);
      expect(home.shops.map((row) => row.name)).toEqual(['가장 오래된 샵']);
      expect(home.total).toBeGreaterThanOrEqual(2);
    });
  });
});
