// 매물이 올라갔는데 답을 받지 못해 다시 누르면 하나만 남고 "이미 올라간 매물이에요"로 답하는지(SLOT-21) 실제 서버 함수로 본다
// (실제 DB, TEST_DATABASE_URL이 있을 때만). 시간대의 시간·서비스 비교는 already-posted.test.ts가 본다.
// 권한 확인과 저장은 진짜를 쓰고, 로그인·요청 시각은 tests/flows/fakes의 가짜를 쓴다

import { eq } from 'drizzle-orm';
import { authUsers } from 'drizzle-orm/supabase';
import { afterAll, beforeEach, expect, it, vi } from 'vitest';

import { menus, owners, profiles, shops, slots, slotWindows } from '@/db/schema';

import { createTestShop, ownerScope, testSlot } from '../../../../../tests/db/fixtures';
import {
  closeTestDb,
  connectCommittedDb,
  describeDb,
  type TestTx,
  withRollback,
} from '../../../../../tests/db/test-db';
import { dataOf, flow, resetFlow, signIn } from '../../../../../tests/flows/fakes';
import { checkSlotDraft, createSlot } from './new/actions';
import { createWindows } from './window/actions';
import { relistSlot, updateSlot } from './actions';
import { seenMenu } from './seen-menu';
import { createSlotInDb } from './slot-create-store';

vi.mock('@/db', async () => (await import('../../../../../tests/flows/fakes')).fakeDb);
vi.mock(
  '@/lib/request-time',
  async () => (await import('../../../../../tests/flows/fakes')).fakeRequestTime,
);
vi.mock(
  '@/server/supabase/server',
  async () => (await import('../../../../../tests/flows/fakes')).fakeSupabase,
);
vi.mock(
  'next/headers',
  async () => (await import('../../../../../tests/flows/fakes')).fakeNextHeaders,
);
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  ...(await import('../../../../../tests/flows/fakes')).fakeNextServer,
}));
vi.mock('next/cache', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/cache')>()),
  refresh: () => {},
}));
// 재등록은 대시보드로 보내면서 끝난다. 여기서는 옮기지 않는다
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  redirect: () => {},
}));

/** true면 "이미 올라갔는지"를 처음 볼 때만 없다고 답한다. 그 직후에 처음 누른 요청의 저장이 끝난 것과 같다 */
const race = vi.hoisted(() => ({ missFirst: false }));
vi.mock('./already-posted-store', async (importActual) => {
  const actual = await importActual<typeof import('./already-posted-store')>();
  const missed = () => {
    const miss = race.missFirst;
    race.missFirst = false;
    return miss;
  };
  return {
    isSlotPosted: async (...args: Parameters<typeof actual.isSlotPosted>) =>
      missed() ? false : actual.isSlotPosted(...args),
    areWindowsPosted: async (...args: Parameters<typeof actual.areWindowsPosted>) =>
      missed() ? false : actual.areWindowsPosted(...args),
  };
});

const kst = (time: string) => new Date(`2026-11-01T${time}:00+09:00`);
const NOW = kst('08:00');
const ALREADY = {
  ok: false,
  error: { code: 'ALREADY_POSTED', message: '이미 올라간 매물이에요' },
};

const slotInput = (menuId: string, start: string, discountRate = 30) => ({
  menuId,
  startAt: kst(start).toISOString(),
  discountRate,
  newCustomerOnly: false,
});

const windowInput = (menuId: string, start: string, end: string) => ({
  ranges: [{ startAt: kst(start).toISOString(), endAt: kst(end).toISOString() }],
  menus: [{ menuId, discountRate: 30 }],
  newCustomerOnly: false,
});

/** 승인된 샵의 원장님으로 들어온다. 메뉴는 커트 20,000원 60분 하나다 */
async function setup(tx: TestTx) {
  flow.db = tx;
  flow.now = NOW;
  const shop = await createTestShop(tx, { status: 'approved' });
  signIn(shop.createdBy, 'owner');
  const [menu] = await tx.select().from(menus).where(eq(menus.id, shop.menuId));
  return { shop, seen: seenMenu(menu) };
}

const slotsOf = (tx: TestTx, shopId: string) =>
  tx.select().from(slots).where(eq(slots.shopId, shopId));

describeDb(
  '올라갔는데 답을 받지 못해 다시 누르면 이미 올라갔다고 알린다 (SLOT-21, 실제 DB)',
  () => {
    beforeEach(() => {
      resetFlow();
      race.missFirst = false;
    });
    afterAll(closeTestDb);

    it('한 시술: 다시 누르면 매물은 하나만 있고, 그사이 메뉴가 바뀌었거나 시작이 가까워졌어도 이미 올라갔다고 알린다', async () => {
      await withRollback(async (tx) => {
        const { shop, seen } = await setup(tx);
        const { shopId, menuId } = shop;
        const input = { ...slotInput(menuId, '14:00'), seen };
        dataOf(await createSlot(shopId, input));

        expect(await createSlot(shopId, input)).toEqual(ALREADY);
        // ②의 [다음]에서도 같은 안내가 나온다
        expect(await checkSlotDraft(shopId, slotInput(menuId, '14:00'))).toEqual(ALREADY);
        await tx.update(menus).set({ listPrice: 22_000 }).where(eq(menus.id, menuId));
        expect(await createSlot(shopId, input)).toEqual(ALREADY);
        flow.now = kst('13:50');
        expect(await createSlot(shopId, input)).toEqual(ALREADY);
        expect(await slotsOf(tx, shopId)).toHaveLength(1);
      });
    });

    it('한 시술: 시작 시각이 다르면 겹친다는 안내 그대로이고, 마감한 매물의 시간에는 다시 올릴 수 있다', async () => {
      await withRollback(async (tx) => {
        const { shop, seen } = await setup(tx);
        const { shopId, menuId } = shop;
        const { slotId } = dataOf(
          await createSlot(shopId, { ...slotInput(menuId, '14:00'), seen }),
        );
        expect(await createSlot(shopId, { ...slotInput(menuId, '14:30'), seen })).toMatchObject({
          ok: false,
          error: { code: 'SLOT_OVERLAP' },
        });
        await tx.update(slots).set({ status: 'closed' }).where(eq(slots.id, slotId));
        dataOf(await createSlot(shopId, { ...slotInput(menuId, '14:00'), seen }));
        expect(await slotsOf(tx, shopId)).toHaveLength(2);
      });
    });

    it('수정과 재등록: 같은 시간에 다른 매물이 있으면 겹친다는 안내 그대로다', async () => {
      await withRollback(async (tx) => {
        const { shop, seen } = await setup(tx);
        const { shopId, menuId } = shop;
        const [posted, cancelled] = await tx
          .insert(slots)
          .values([
            testSlot(shop, '14:00', '15:00'),
            testSlot(shop, '14:00', '15:00', { status: 'cancelled' }),
          ])
          .returning();
        const other = dataOf(await createSlot(shopId, { ...slotInput(menuId, '16:00'), seen }));
        const overlap = { ok: false, error: { code: 'SLOT_OVERLAP' } };

        const opened = {
          menuId,
          startAt: kst('16:00').toISOString(),
          discountRate: 30,
          newCustomerOnly: false,
        };
        const moved = { ...slotInput(menuId, '14:00'), seen, opened };
        expect(await updateSlot(shopId, other.slotId, moved)).toMatchObject(overlap);
        expect(await relistSlot(shopId, cancelled.id, seen)).toMatchObject(overlap);
        expect((await slotsOf(tx, shopId)).map((slot) => slot.id).sort()).toEqual(
          [posted.id, cancelled.id, other.slotId].sort(),
        );
      });
    });

    it('시간대: 다시 누르면 시간대는 하나만 있고 이미 올라갔다고 알린다. 시간이 다르면 겹친다는 안내 그대로다', async () => {
      await withRollback(async (tx) => {
        const { shop, seen } = await setup(tx);
        const { shopId, menuId } = shop;
        const input = windowInput(menuId, '13:00', '18:00');
        dataOf(await createWindows(shopId, input, [seen]));

        expect(await createWindows(shopId, input, [seen])).toEqual(ALREADY);
        await tx.update(menus).set({ listPrice: 22_000 }).where(eq(menus.id, menuId));
        expect(await createWindows(shopId, input, [seen])).toEqual(ALREADY);

        const now = [{ ...seen, listPrice: 22_000 }];
        expect(
          await createWindows(shopId, windowInput(menuId, '13:00', '17:00'), now),
        ).toMatchObject({ ok: false, error: { code: 'WINDOW_OVERLAP' } });
        expect(
          await tx.select().from(slotWindows).where(eq(slotWindows.shopId, shopId)),
        ).toHaveLength(1);
      });
    });

    it('한 시술: 이미 올라갔는지 본 직후에 처음 누른 것이 저장돼도, 겹친다고 하지 않고 이미 올라갔다고 알린다', async () => {
      await withRollback(async (tx) => {
        const { shop, seen } = await setup(tx);
        const { shopId, menuId } = shop;
        const slot = { ...slotInput(menuId, '10:00'), seen };
        dataOf(await createSlot(shopId, slot));
        race.missFirst = true;
        expect(await createSlot(shopId, slot)).toEqual(ALREADY);
        expect(race.missFirst).toBe(false);
        expect(await slotsOf(tx, shopId)).toHaveLength(1);
      });
    });

    it('시간대: 이미 올라갔는지 본 직후에 처음 누른 것이 저장돼도, 겹친다고 하지 않고 이미 올라갔다고 알린다', async () => {
      await withRollback(async (tx) => {
        const { shop, seen } = await setup(tx);
        const { shopId, menuId } = shop;
        const window = windowInput(menuId, '13:00', '18:00');
        dataOf(await createWindows(shopId, window, [seen]));
        race.missFirst = true;
        expect(await createWindows(shopId, window, [seen])).toEqual(ALREADY);
        expect(race.missFirst).toBe(false);
      });
    });

    // 연결이 둘 이상이고 데이터가 저장(커밋)돼 있어야 해서, 따로 둔 DB(connectCommittedDb)에 저장하고 끝에 지운다
    it('한 시술: 처음 누른 것이 저장되는 중에 다시 눌러도 매물은 하나만 있고 이미 올라갔다고 알린다', async () => {
      // 잠금을 끝없이 기다리면 3초 뒤 실패시킨다(테스트가 멈추지 않게)
      const db = connectCommittedDb({ lock_timeout: 3000 });
      try {
        const shop = await db.transaction((tx) =>
          createTestShop(tx, {
            status: 'approved',
            name: '[동시 테스트] 두 번 누르는 샵',
            location: { lng: 129.0403, lat: 35.1151 },
            sido: '부산',
            sigungu: '동시테스트구',
          }),
        );
        try {
          for (const start of ['09:00', '11:00', '13:00', '15:00', '17:00']) {
            const press = () =>
              createSlotInDb(
                db,
                ownerScope(shop.shopId),
                shop.createdBy,
                slotInput(shop.menuId, start),
                NOW,
              );
            const results = await Promise.all([press(), press()]);
            expect(results.filter((result) => result.ok)).toHaveLength(1);
            expect(results.find((result) => !result.ok)).toEqual(ALREADY);
          }
          expect(await db.select().from(slots).where(eq(slots.shopId, shop.shopId))).toHaveLength(
            5,
          );
        } finally {
          await db.transaction(async (tx) => {
            await tx.delete(slots).where(eq(slots.shopId, shop.shopId));
            await tx.delete(menus).where(eq(menus.shopId, shop.shopId));
            await tx.delete(shops).where(eq(shops.id, shop.shopId));
            await tx.delete(owners).where(eq(owners.userId, shop.createdBy));
            await tx.delete(profiles).where(eq(profiles.id, shop.createdBy));
            await tx.delete(authUsers).where(eq(authUsers.id, shop.createdBy));
          });
        }
      } finally {
        await db.$client.end();
      }
    });
  },
);
