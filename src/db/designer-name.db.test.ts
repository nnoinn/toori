// S-110 1번 PR(칸만, 마이그레이션 0026, #615)을 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// - 디자이너 이름(메뉴·매물·시간대 서비스)은 비어 있거나, 앞뒤 공백 없는 빈 글자 아닌 이름이다(같은 묶음은 화면에 적은 그대로 보인다)
// - 마감 사유에 같은 시간 예약(same_time_booked)이 있다
// - 예약의 같은 시간 매물 다시 연 시각은 처음에 비어 있다
// - 추가 요금 옵션(S-111, #659)은 메뉴·매물·시간대 서비스 모두 기본 빈 목록이고, 배열이며 메뉴당 줄 수 상한(정책 값) 이하만 받는다
// - 디자이너 이름과 디자이너(designer_id)는 둘 다 있거나 둘 다 비어 있다(0040, S-414)
// 겹침 규칙은 slot-windows.db.test.ts에서 본다

import { DrizzleQueryError, eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import {
  type ExtraOption,
  menus,
  reservations,
  slots,
  slotWindowBlocks,
  slotWindowMenus,
  slotWindows,
} from '@/db/schema';
import { EXTRA_OPTIONS_PER_MENU } from '@/server/policy';

import {
  createTestCustomer,
  createTestReservation,
  createTestShop,
  designerNamed,
  testSlot,
} from '../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../tests/db/test-db';

const at = (hm: string) => new Date(`2026-11-01T${hm}:00+09:00`);

/** savepoint 안에서 돌려 실패한 DB 오류를 돌려준다. 성공하면 undefined */
async function failure(tx: TestTx, run: (t: TestTx) => Promise<unknown>): Promise<unknown> {
  try {
    await tx.transaction(async (t) => {
      await run(t);
    });
  } catch (error) {
    return error instanceof DrizzleQueryError ? error.cause : error;
  }
  return undefined;
}

describeDb('디자이너 이름·같은 시간 예약 칸 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('메뉴·매물·시간대 서비스의 디자이너 이름은 비어 있거나 앞뒤 공백 없는 이름이다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const [window] = await tx
        .insert(slotWindows)
        .values({
          shopId: shop.shopId,
          startAt: at('14:00'),
          endAt: at('17:00'),
          publishAt: new Date('2026-10-30T10:00:00+09:00'),
          status: 'published',
          createdBy: shop.createdBy,
        })
        .returning({ id: slotWindows.id });
      const windowMenu = (designerName: string | null) => ({
        windowId: window.id,
        menuId: shop.menuId,
        serviceType: 'cut',
        menuName: '커트',
        listPrice: 20_000,
        durationMinutes: 60,
        discountRate: 30,
        salePrice: 14_000,
        designerName,
      });
      const setMenuName = (designerName: string | null) => (t: TestTx) =>
        t.update(menus).set({ designerName }).where(eq(menus.id, shop.menuId));

      for (const bad of ['', ' 지수', '지수 ']) {
        expect(await failure(tx, setMenuName(bad)), bad).toMatchObject({
          code: '23514',
          constraint_name: 'menus_designer_name_check',
        });
        expect(
          await failure(tx, (t) =>
            t.insert(slots).values(testSlot(shop, '10:00', '11:00', { designerName: bad })),
          ),
          bad,
        ).toMatchObject({ code: '23514', constraint_name: 'slots_designer_name_check' });
        expect(
          await failure(tx, (t) => t.insert(slotWindowMenus).values(windowMenu(bad))),
          bad,
        ).toMatchObject({
          code: '23514',
          constraint_name: 'slot_window_menus_designer_name_check',
        });
      }

      const jisu = await designerNamed(tx, shop.shopId, '지수 원장');
      await tx.update(menus).set(jisu).where(eq(menus.id, shop.menuId));
      const [slot] = await tx
        .insert(slots)
        .values(testSlot(shop, '10:00', '11:00', jisu))
        .returning({ designerName: slots.designerName });
      const [unnamed] = await tx
        .insert(slots)
        .values(testSlot(shop, '11:00', '12:00'))
        .returning({ designerName: slots.designerName });
      const [windowRow] = await tx
        .insert(slotWindowMenus)
        .values({ ...windowMenu(null), ...jisu })
        .returning({ designerName: slotWindowMenus.designerName });
      const [menu] = await tx
        .select({ designerName: menus.designerName })
        .from(menus)
        .where(eq(menus.id, shop.menuId));
      expect([menu, slot, unnamed, windowRow]).toEqual([
        { designerName: '지수 원장' },
        { designerName: '지수 원장' },
        { designerName: null },
        { designerName: '지수 원장' },
      ]);
    });
  });

  it('디자이너 이름과 디자이너는 둘 다 있거나 둘 다 비어 있다: 하나만 넣으면 네 표 모두 막힌다(0040, DESIGNER-13)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const jisu = await designerNamed(tx, shop.shopId, '지수');
      const [window] = await tx
        .insert(slotWindows)
        .values({
          shopId: shop.shopId,
          startAt: at('14:00'),
          endAt: at('17:00'),
          publishAt: new Date('2026-10-30T10:00:00+09:00'),
          status: 'published',
          createdBy: shop.createdBy,
        })
        .returning({ id: slotWindows.id });
      type Pair = { designerName: string | null; designerId: string | null };
      const saves: Record<string, (pair: Pair) => (t: TestTx) => Promise<unknown>> = {
        menus: (pair) => (t) => t.update(menus).set(pair).where(eq(menus.id, shop.menuId)),
        slots: (pair) => (t) => t.insert(slots).values(testSlot(shop, '10:00', '11:00', pair)),
        slot_window_menus: (pair) => (t) =>
          t.insert(slotWindowMenus).values({
            windowId: window.id,
            menuId: shop.menuId,
            serviceType: 'cut',
            menuName: '커트',
            listPrice: 20_000,
            durationMinutes: 60,
            discountRate: 30,
            salePrice: 14_000,
            ...pair,
          }),
        slot_window_blocks: (pair) => (t) =>
          t.insert(slotWindowBlocks).values({
            windowId: window.id,
            startAt: at('14:00'),
            endAt: at('15:00'),
            createdBy: shop.createdBy,
            ...pair,
          }),
      };
      for (const [table, save] of Object.entries(saves)) {
        const blocked = { code: '23514', constraint_name: `${table}_designer_pair_check` };
        expect(await failure(tx, save({ ...jisu, designerId: null })), table).toMatchObject(
          blocked,
        );
        expect(await failure(tx, save({ ...jisu, designerName: null })), table).toMatchObject(
          blocked,
        );
        // 둘 다 있으면 된다
        expect(await failure(tx, save(jisu)), table).toBeUndefined();
      }
    });
  });

  it('같은 시간 예약으로 마감할 수 있고, 예약의 다시 연 시각은 처음에 비어 있다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const { customerId } = await createTestCustomer(tx);
      const [closed] = await tx
        .insert(slots)
        .values(
          testSlot(shop, '13:00', '14:00', {
            status: 'closed',
            closeReason: 'same_time_booked',
            closedAt: at('09:00'),
          }),
        )
        .returning({ closeReason: slots.closeReason });
      expect(closed).toEqual({ closeReason: 'same_time_booked' });
      expect(
        await failure(tx, (t) =>
          t.insert(slots).values(
            testSlot(shop, '15:00', '16:00', {
              status: 'closed',
              closeReason: 'same_time',
              closedAt: at('09:00'),
            }),
          ),
        ),
      ).toMatchObject({ code: '23514', constraint_name: 'slots_close_reason_check' });

      const { reservation } = await createTestReservation(
        tx,
        shop,
        customerId,
        '10:00',
        '11:00',
        'cancelled',
      );
      expect(reservation.sameTimeReopenedAt).toBeNull();
      await tx
        .update(reservations)
        .set({ sameTimeReopenedAt: at('09:30') })
        .where(eq(reservations.id, reservation.id));
      const [row] = await tx
        .select({ sameTimeReopenedAt: reservations.sameTimeReopenedAt })
        .from(reservations)
        .where(eq(reservations.id, reservation.id));
      expect(row.sameTimeReopenedAt).toEqual(at('09:30'));
    });
  });
  it('추가 요금 옵션은 기본 빈 목록이고, 배열이며 줄 수 상한(정책 값) 이하만 받는다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const [window] = await tx
        .insert(slotWindows)
        .values({
          shopId: shop.shopId,
          startAt: at('14:00'),
          endAt: at('17:00'),
          publishAt: new Date('2026-10-30T10:00:00+09:00'),
          status: 'published',
          createdBy: shop.createdBy,
        })
        .returning({ id: slotWindows.id });
      const option = (n: number): ExtraOption => ({
        id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
        name: `옵션 ${n}`,
        amount: 5_000,
        ...(n % 2 === 0 ? { group: '기장' } : {}),
      });
      const options = (count: number) => Array.from({ length: count }, (_, i) => option(i + 1));

      // 넣지 않으면 빈 목록
      const [slot] = await tx
        .insert(slots)
        .values(testSlot(shop, '10:00', '11:00'))
        .returning({ id: slots.id, extraOptions: slots.extraOptions });
      const [windowMenu] = await tx
        .insert(slotWindowMenus)
        .values({
          windowId: window.id,
          menuId: shop.menuId,
          serviceType: 'cut',
          menuName: '커트',
          listPrice: 20_000,
          durationMinutes: 60,
          discountRate: 30,
          salePrice: 14_000,
        })
        .returning({ id: slotWindowMenus.id, extraOptions: slotWindowMenus.extraOptions });
      const [menu] = await tx
        .select({ extraOptions: menus.extraOptions })
        .from(menus)
        .where(eq(menus.id, shop.menuId));
      expect([menu.extraOptions, slot.extraOptions, windowMenu.extraOptions]).toEqual([[], [], []]);

      // 배열이 아니거나 상한보다 많으면 막힌다(세 표 모두 같은 check)
      const tooMany = options(EXTRA_OPTIONS_PER_MENU + 1);
      const notArray = { id: 'x' } as unknown as ExtraOption[];
      for (const bad of [tooMany, notArray]) {
        expect(
          await failure(tx, (t) =>
            t.update(menus).set({ extraOptions: bad }).where(eq(menus.id, shop.menuId)),
          ),
        ).toMatchObject({ code: '23514', constraint_name: 'menus_extra_options_check' });
        expect(
          await failure(tx, (t) =>
            t.update(slots).set({ extraOptions: bad }).where(eq(slots.id, slot.id)),
          ),
        ).toMatchObject({ code: '23514', constraint_name: 'slots_extra_options_check' });
        expect(
          await failure(tx, (t) =>
            t
              .update(slotWindowMenus)
              .set({ extraOptions: bad })
              .where(eq(slotWindowMenus.id, windowMenu.id)),
          ),
        ).toMatchObject({
          code: '23514',
          constraint_name: 'slot_window_menus_extra_options_check',
        });
      }

      // 상한까지는 받고, 적은 순서와 묶음이 그대로 남는다
      const full = options(EXTRA_OPTIONS_PER_MENU);
      await tx.update(menus).set({ extraOptions: full }).where(eq(menus.id, shop.menuId));
      const [saved] = await tx
        .select({ extraOptions: menus.extraOptions })
        .from(menus)
        .where(eq(menus.id, shop.menuId));
      expect(saved.extraOptions).toEqual(full);
    });
  });
});
