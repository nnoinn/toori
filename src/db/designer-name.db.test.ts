// S-110 1번 PR(칸만, 마이그레이션 0026, #615)을 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// - 디자이너 이름(메뉴·매물·시간대 서비스)은 비어 있거나, 앞뒤 공백 없는 빈 글자 아닌 이름이다(같은 묶음은 글자가 똑같아야 같은 사람)
// - 마감 사유에 같은 시간 예약(same_time_booked)이 있다
// - 예약의 같은 시간 매물 다시 연 시각은 처음에 비어 있다
// 겹침 규칙은 아직 그대로라(2번 PR에서 바꾼다) 여기서는 보지 않는다

import { DrizzleQueryError, eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { menus, reservations, slots, slotWindowMenus, slotWindows } from '@/db/schema';

import {
  createTestCustomer,
  createTestReservation,
  createTestShop,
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

      await setMenuName('지수 원장')(tx);
      const [slot] = await tx
        .insert(slots)
        .values(testSlot(shop, '10:00', '11:00', { designerName: '지수 원장' }))
        .returning({ designerName: slots.designerName });
      const [unnamed] = await tx
        .insert(slots)
        .values(testSlot(shop, '11:00', '12:00'))
        .returning({ designerName: slots.designerName });
      const [windowRow] = await tx
        .insert(slotWindowMenus)
        .values(windowMenu('지수 원장'))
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
});
