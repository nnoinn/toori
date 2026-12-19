// 시간대 [예약하기]를 두 손님이 동시에 눌렀을 때(S-110 2-1, #615 7번)를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// 0028에서 매물 겹침 제약(slots_no_overlap)을 빼서, 같은 시간을 동시에 고른 뒤 사람은 샵 줄 잠금이 막는다.
// 동시에 누르려면 연결이 둘 이상이고 데이터가 저장(커밋)돼 있어야 해서, withRollback 대신 연결을 따로 열고 만든 데이터를 끝에 지운다
// (src/server/payments/hold-concurrency.db.test.ts와 같은 방식). 다른 테스트와 섞이지 않게 샵 위치를 부산에 둔다.

import { eq, inArray, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import { authUsers } from 'drizzle-orm/supabase';
import postgres from 'postgres';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';

import * as schema from '@/db/schema';
import {
  customers,
  menus,
  owners,
  profiles,
  shops,
  slotHoldLogs,
  slots,
  slotWindowMenus,
  slotWindows,
} from '@/db/schema';

import { createTestCustomer, createTestShop } from '../../../tests/db/fixtures';
import { assertLocalTestDb, describeDb } from '../../../tests/db/test-db';
import { lockShopRow } from '@/server/slots/same-time';
import { acquireWindowHold, type WindowHoldOutcome } from './hold-store';
import { closeWindow, insertSlotWindows } from './store';

const at = (hm: string) => new Date(`2026-11-01T${hm}:00+09:00`);
const NOW = at('09:00');
const REPEAT = 5;
/** 이 파일의 연결 이름. 잠금을 기다리는 연결이 우리 것인지 가린다 */
const APP = 'window-hold-concurrency';

function connect() {
  const url = process.env.TEST_DATABASE_URL!;
  assertLocalTestDb(url);
  return drizzle(
    postgres(url, { max: 4, onnotice: () => {}, connection: { application_name: APP } }),
    {
      schema,
      casing: 'snake_case',
    },
  );
}

describeDb('시간대 [예약하기] 동시에 누르기 (실제 DB, 연결 여러 개)', () => {
  let db: ReturnType<typeof connect>;
  const made = {
    userIds: [] as string[],
    customerIds: [] as string[],
    shopId: '',
    menuId: '',
    windowId: '',
  };

  beforeAll(async () => {
    db = connect();
    await db.transaction(async (tx) => {
      const shop = await createTestShop(tx, {
        status: 'approved',
        name: '[동시 테스트] 시간대 샵',
        location: { lng: 129.0756, lat: 35.1796 },
        sido: '부산',
        sigungu: '동시테스트구',
      });
      const a = await createTestCustomer(tx);
      const b = await createTestCustomer(tx);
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
      made.shopId = shop.shopId;
      made.menuId = shop.menuId;
      made.windowId = window.id;
      made.customerIds = [a.customerId, b.customerId];
      made.userIds = [shop.createdBy, a.userId, b.userId];
    });
  });

  afterAll(async () => {
    if (!db) return;
    await db.transaction(async (tx) => {
      // 홀딩 기록(X-305)이 칸·시간대를 가리켜서 먼저 지운다
      await tx.delete(slotHoldLogs).where(eq(slotHoldLogs.windowId, made.windowId));
      await tx.delete(slots).where(eq(slots.shopId, made.shopId));
      await tx.delete(slotWindowMenus).where(eq(slotWindowMenus.windowId, made.windowId));
      await tx.delete(slotWindows).where(eq(slotWindows.shopId, made.shopId));
      await tx.delete(menus).where(eq(menus.shopId, made.shopId));
      await tx.delete(shops).where(eq(shops.id, made.shopId));
      await tx.delete(owners).where(inArray(owners.userId, made.userIds));
      await tx.delete(customers).where(inArray(customers.id, made.customerIds));
      await tx.delete(profiles).where(inArray(profiles.id, made.userIds));
      await tx.delete(authUsers).where(inArray(authUsers.id, made.userIds));
    });
    await db.$client.end();
  });

  /** 시간대 안에서 만든 칸을 지운다. 홀딩 기록(X-305)이 칸을 가리켜서 먼저 지운다 */
  async function clearWindowSlots() {
    await db.delete(slotHoldLogs).where(eq(slotHoldLogs.windowId, made.windowId));
    await db.delete(slots).where(eq(slots.windowId, made.windowId));
  }

  beforeEach(async () => {
    // 앞 차례에 만든 칸과 그 홀딩 기록을 지운다(시간대만 남긴다)
    await clearWindowSlots();
  });

  it(`같은 시간대에서 같은 시간을 동시에 고르면 한 명만 홀딩되고 다른 한 명은 TIME_TAKEN이다(${REPEAT}번)`, async () => {
    for (let round = 0; round < REPEAT; round++) {
      await clearWindowSlots();
      const hold = (customerId: string) =>
        db.transaction((tx) =>
          acquireWindowHold(tx, {
            windowId: made.windowId,
            menuId: made.menuId,
            startAt: at('14:00'),
            customerId,
            now: NOW,
          }),
        );
      const results: WindowHoldOutcome[] = await Promise.all(made.customerIds.map(hold));
      expect(results.filter((result) => result.ok)).toHaveLength(1);
      expect(results.filter((result) => !result.ok)).toEqual([{ ok: false, code: 'TIME_TAKEN' }]);
      const made14 = await db
        .select({ id: slots.id })
        .from(slots)
        .where(eq(slots.windowId, made.windowId));
      expect(made14).toHaveLength(1);
    }
  });

  /** 우리 연결 하나가 다른 연결의 잠금을 기다릴 때까지 기다린다(최대 5초) */
  async function waitUntilBlocked() {
    for (let tries = 0; tries < 100; tries++) {
      const [row] = await db.execute<{ n: number }>(sql`
        select count(*)::int as n from pg_stat_activity
        where application_name = ${APP} and wait_event_type = 'Lock'`);
      if (row.n > 0) return;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('[예약하기]가 잠금을 기다리지 않아요');
  }

  it('원장님이 샵 줄을 잠그고 시간대를 마감하는 사이 [예약하기]를 눌러도 서로 기다리다 실패하지 않고, 손님은 마감된 시간대라 잡지 못한다', async () => {
    let hold: Promise<WindowHoldOutcome> | undefined;
    try {
      // 부분 마감·디자이너 숨기기의 순서: 샵 줄을 잠근 뒤 시간대를 마감한다
      await db.transaction(async (tx) => {
        await lockShopRow(tx, made.shopId);
        hold = db.transaction((other) =>
          acquireWindowHold(other, {
            windowId: made.windowId,
            menuId: made.menuId,
            startAt: at('15:00'),
            customerId: made.customerIds[0],
            now: NOW,
          }),
        );
        // 아래 마감이 실패하면 기다리지 않은 약속이 되지 않게 미리 받아 둔다(결과는 밑에서 본다)
        hold.catch(() => {});
        await waitUntilBlocked();
        const closed = await closeWindow(tx, {
          shopId: made.shopId,
          windowId: made.windowId,
          reason: 'other_channel',
          now: NOW,
        });
        expect(closed).toMatchObject({ ok: true, keptSlots: [] });
      });
      expect(await hold).toEqual({ ok: false, code: 'SLOT_NOT_AVAILABLE' });
    } finally {
      await hold?.catch(() => {});
      // 다른 테스트가 쓰게 시간대를 다시 연다
      await db
        .update(slotWindows)
        .set({ status: 'published', closeReason: null, closedAt: null })
        .where(eq(slotWindows.id, made.windowId));
    }
  });
});
