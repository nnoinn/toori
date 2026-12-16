// 같은 샵 매물·시간대의 겹침 규칙을 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다(마이그레이션 0011 → 0028, S-110 #615).
// "같은 묶음": 같은 샵·겹치는 시간·디자이너 이름이 같거나 한쪽이라도 비어 있다.
// - 시간대끼리: 같은 디자이너(이름이 빈 서비스 포함)가 든 게시예정·게시중 시간대끼리만 막는다(트리거, 오류 이름 slot_windows_no_overlap)
// - 한 시술 매물과 시간대: 겹쳐도 저장된다(예약할 때 연동)
// - 같은 묶음의 예약은 하나만: 예약됨이 되는 매물과 판매 전 한 시술 매물은 같은 묶음의 예약된 매물과 겹치면 막는다(slots_same_time_reserved)
// - 같은 서비스·같은 시작 시각의 판매 전·예약됨 한 시술 매물은 하나만(slots_same_menu_start_unique)

import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { menus, slots, slotWindowMenus, slotWindows } from '@/db/schema';

import {
  createTestDesigner,
  createTestShop,
  designerNamed,
  type TestShop,
  testSlot,
} from '../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../tests/db/test-db';

/** 'HH:MM'(2026-11-01, 한국 시간) */
const at = (hm: string) => new Date(`2026-11-01T${hm}:00+09:00`);

/** savepoint 안에서 돌려 막혔으면 어긴 제약 이름, 통과했으면 null. 바깥 트랜잭션은 계속 쓸 수 있다 */
async function violated(tx: TestTx, run: (t: TestTx) => Promise<unknown>) {
  try {
    await tx.transaction(async (t) => {
      await run(t);
    });
    return null;
  } catch (error) {
    const cause = (error as { cause?: unknown }).cause ?? error;
    return (cause as { constraint_name?: string }).constraint_name ?? String(cause);
  }
}

function windowRow(
  shop: TestShop,
  start: string,
  end: string,
  extra: Partial<typeof slotWindows.$inferInsert> = {},
) {
  return {
    shopId: shop.shopId,
    startAt: at(start),
    endAt: at(end),
    publishAt: new Date('2026-10-30T10:00:00+09:00'),
    status: 'published',
    createdBy: shop.createdBy,
    ...extra,
  } satisfies typeof slotWindows.$inferInsert;
}

async function insertWindow(
  tx: TestTx,
  shop: TestShop,
  start: string,
  end: string,
  extra: Partial<typeof slotWindows.$inferInsert> = {},
) {
  const [row] = await tx
    .insert(slotWindows)
    .values(windowRow(shop, start, end, extra))
    .returning({ id: slotWindows.id });
  return row.id;
}

/** 디자이너 이름마다 메뉴를 하나씩 만든다(시간대 서비스 줄은 메뉴당 한 번) */
async function menuFor(tx: TestTx, shop: TestShop, designerName: string | null) {
  const [row] = await tx
    .insert(menus)
    .values({
      shopId: shop.shopId,
      serviceType: 'cut',
      name: `커트 ${designerName ?? '이름 없음'} ${crypto.randomUUID().slice(0, 4)}`,
      listPrice: 20_000,
      durationMinutes: 60,
      sortOrder: 9,
      ...(await designerNamed(tx, shop.shopId, designerName)),
    })
    .returning({ id: menus.id });
  return row.id;
}

/** 시간대와 그 서비스 줄(디자이너마다 한 줄)을 넣는다. 서비스 줄을 넣을 때 겹침을 본다 */
async function insertWindowWith(
  tx: TestTx,
  shop: TestShop,
  start: string,
  end: string,
  designers: (string | null)[],
  extra: Partial<typeof slotWindows.$inferInsert> = {},
) {
  const windowId = await insertWindow(tx, shop, start, end, extra);
  for (const designerName of designers) {
    await tx.insert(slotWindowMenus).values({
      windowId,
      menuId: await menuFor(tx, shop, designerName),
      serviceType: 'cut',
      menuName: '커트',
      listPrice: 20_000,
      durationMinutes: 60,
      discountRate: 30,
      salePrice: 14_000,
      ...(await designerNamed(tx, shop.shopId, designerName)),
    });
  }
  return windowId;
}

describeDb('같은 샵 매물·시간대 겹침 규칙 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('같은 디자이너(이름이 빈 서비스 포함)가 든 게시예정·게시중 시간대끼리만 겹칠 수 없다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const other = await createTestShop(tx, { status: 'approved' });
      await insertWindowWith(tx, shop, '13:00', '18:00', ['지수']);
      const window = (start: string, end: string, designers: (string | null)[], extra = {}) =>
        violated(tx, (t) => insertWindowWith(t, shop, start, end, designers, extra));

      // 같은 디자이너, 이름이 빈 서비스(모두와 묶인다), 같은 디자이너가 든 여러 디자이너 시간대는 막힌다
      expect(await window('17:00', '19:00', ['지수'])).toBe('slot_windows_no_overlap');
      expect(await window('15:00', '16:00', [null])).toBe('slot_windows_no_overlap');
      expect(await window('15:00', '16:00', ['민지', '지수'], { status: 'scheduled' })).toBe(
        'slot_windows_no_overlap',
      );
      // 다른 디자이너, 이어 붙이기, 마감한 시간대, 다른 샵은 된다
      expect(await window('15:00', '16:00', ['민지'])).toBeNull();
      expect(await window('18:00', '20:00', ['지수'])).toBeNull();
      expect(await window('13:00', '18:00', ['지수'], { status: 'closed' })).toBeNull();
      expect(
        await violated(tx, (t) => insertWindowWith(t, other, '13:00', '18:00', ['지수'])),
      ).toBeNull();

      // 마감한 시간대를 다시 게시중으로 바꿀 때도 본다
      const closedId = await insertWindowWith(tx, shop, '13:00', '15:00', ['지수'], {
        status: 'closed',
      });
      expect(
        await violated(tx, (t) =>
          t.update(slotWindows).set({ status: 'published' }).where(eq(slotWindows.id, closedId)),
        ),
      ).toBe('slot_windows_no_overlap');
    });
  });

  it('한 시술 매물과 시간대는 서로 겹쳐도 저장된다(예약할 때 연동한다)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      await insertWindowWith(tx, shop, '13:00', '18:00', [null]);
      expect(
        await violated(tx, (t) => t.insert(slots).values(testSlot(shop, '17:00', '18:00'))),
      ).toBeNull();
      await tx.insert(slots).values(testSlot(shop, '10:00', '11:00', { status: 'reserved' }));
      expect(
        await violated(tx, (t) => insertWindowWith(t, shop, '09:00', '12:00', [null])),
      ).toBeNull();
    });
  });

  it('같은 묶음의 예약은 하나만: 예약됨이 되는 매물과 판매 전 한 시술 매물은 같은 묶음의 예약과 겹치면 막힌다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const windowId = await insertWindowWith(tx, shop, '13:00', '18:00', ['지수', '민지']);
      await tx.insert(slots).values(
        testSlot(shop, '10:00', '11:00', {
          status: 'reserved',
          ...(await designerNamed(tx, shop.shopId, '지수')),
        }),
      );
      const slot = (start: string, end: string, extra: Partial<typeof slots.$inferInsert>) =>
        violated(tx, (t) => t.insert(slots).values(testSlot(shop, start, end, extra)));

      // 같은 디자이너·이름이 빈 판매 전 한 시술 매물은 이미 예약이 있는 시간에 올릴 수 없다
      expect(await slot('10:30', '11:30', await designerNamed(tx, shop.shopId, '지수'))).toBe(
        'slots_same_time_reserved',
      );
      expect(await slot('10:30', '11:30', { status: 'scheduled' })).toBe(
        'slots_same_time_reserved',
      );
      // 다른 디자이너, 이어 붙이기, 마감한 매물은 된다
      expect(await slot('10:30', '11:30', await designerNamed(tx, shop.shopId, '민지'))).toBeNull();
      expect(await slot('11:00', '12:00', await designerNamed(tx, shop.shopId, '지수'))).toBeNull();
      expect(
        await slot('10:00', '11:00', {
          ...(await designerNamed(tx, shop.shopId, '지수')),
          status: 'closed',
          closeReason: 'same_time_booked',
          closedAt: at('09:00'),
        }),
      ).toBeNull();

      // 시간대 안 칸: 판매 전(결제 중)은 보지 않고, 예약됨이 될 때 같은 묶음의 예약과 겹치면 막힌다
      await tx.insert(slots).values(
        testSlot(shop, '14:00', '15:00', {
          windowId,
          status: 'reserved',
          ...(await designerNamed(tx, shop.shopId, '지수')),
        }),
      );
      expect(
        await slot('14:00', '15:00', {
          windowId,
          ...(await designerNamed(tx, shop.shopId, '지수')),
        }),
      ).toBeNull();
      expect(
        await slot('14:00', '15:00', {
          windowId,
          ...(await designerNamed(tx, shop.shopId, '지수')),
          status: 'reserved',
        }),
      ).toBe('slots_same_time_reserved');
      expect(
        await slot('14:00', '15:00', {
          windowId,
          ...(await designerNamed(tx, shop.shopId, '민지')),
          status: 'reserved',
        }),
      ).toBeNull();
    });
  });

  it('이름이 아니라 디자이너로 본다: 이름이 같아도 다른 디자이너면 겹쳐도 되고, 이름이 달라도 같은 디자이너면 막힌다(DESIGNER-06)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      // 그만둔(숨긴) 지수와 새로 온 지수는 다른 사람이다
      const before = await createTestDesigner(tx, shop.shopId, '지수', {
        hiddenAt: new Date('2026-10-01T00:00:00+09:00'),
      });
      const jisu = await createTestDesigner(tx, shop.shopId, '지수');
      await tx.insert(slots).values(
        testSlot(shop, '10:00', '11:00', {
          status: 'reserved',
          designerName: '지수',
          designerId: jisu,
        }),
      );
      const slot = (extra: Partial<typeof slots.$inferInsert>) =>
        violated(tx, (t) => t.insert(slots).values(testSlot(shop, '10:30', '11:30', extra)));
      expect(await slot({ designerName: '지수 실장', designerId: jisu })).toBe(
        'slots_same_time_reserved',
      );

      // 이름이 같아도 다른 디자이너라 저장된다
      const [moving] = await tx
        .insert(slots)
        .values(testSlot(shop, '10:30', '11:30', { designerName: '지수', designerId: before }))
        .returning({ id: slots.id });
      // 판매 전 매물의 디자이너만 바꿔도 다시 본다
      expect(
        await violated(tx, (t) =>
          t.update(slots).set({ designerId: jisu }).where(eq(slots.id, moving.id)),
        ),
      ).toBe('slots_same_time_reserved');

      // 시간대끼리도 같다
      const windowMenu = (windowId: string, menuId: string, name: string, designerId: string) => ({
        windowId,
        menuId,
        serviceType: 'cut',
        menuName: '커트',
        listPrice: 20_000,
        durationMinutes: 60,
        discountRate: 30,
        salePrice: 14_000,
        designerName: name,
        designerId,
      });
      const first = await insertWindow(tx, shop, '13:00', '15:00');
      const second = await insertWindow(tx, shop, '14:00', '16:00');
      await tx.insert(slotWindowMenus).values(windowMenu(first, shop.menuId, '지수', jisu));
      expect(
        await violated(tx, (t) =>
          t.insert(slotWindowMenus).values(windowMenu(second, shop.menuId, '지수 실장', jisu)),
        ),
      ).toBe('slot_windows_no_overlap');
      await tx.insert(slotWindowMenus).values(windowMenu(second, shop.menuId, '지수', before));
      expect(
        await violated(tx, (t) =>
          t
            .update(slotWindowMenus)
            .set({ designerId: jisu })
            .where(eq(slotWindowMenus.windowId, second)),
        ),
      ).toBe('slot_windows_no_overlap');
    });
  });

  it('임시: 시간대끼리도 이름이 아니라 디자이너로 본다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      // 그만둔(숨긴) 지수와 새로 온 지수는 다른 사람이다
      const before = await createTestDesigner(tx, shop.shopId, '지수', {
        hiddenAt: new Date('2026-10-01T00:00:00+09:00'),
      });
      const jisu = await createTestDesigner(tx, shop.shopId, '지수');
      // 시간대끼리도 같다
      const windowMenu = (windowId: string, menuId: string, name: string, designerId: string) => ({
        windowId,
        menuId,
        serviceType: 'cut',
        menuName: '커트',
        listPrice: 20_000,
        durationMinutes: 60,
        discountRate: 30,
        salePrice: 14_000,
        designerName: name,
        designerId,
      });
      const first = await insertWindow(tx, shop, '13:00', '15:00');
      const second = await insertWindow(tx, shop, '14:00', '16:00');
      await tx.insert(slotWindowMenus).values(windowMenu(first, shop.menuId, '지수', jisu));
      expect(
        await violated(tx, (t) =>
          t.insert(slotWindowMenus).values(windowMenu(second, shop.menuId, '지수 실장', jisu)),
        ),
      ).toBe('slot_windows_no_overlap');
      await tx.insert(slotWindowMenus).values(windowMenu(second, shop.menuId, '지수', before));
      expect(
        await violated(tx, (t) =>
          t
            .update(slotWindowMenus)
            .set({ designerId: jisu })
            .where(eq(slotWindowMenus.windowId, second)),
        ),
      ).toBe('slot_windows_no_overlap');
    });
  });

  it('같은 서비스·같은 시작 시각의 판매 전·예약됨 한 시술 매물은 하나만 둔다(시간대 안 칸·마감한 매물은 빼요)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const otherMenu = await menuFor(tx, shop, null);
      const windowId = await insertWindowWith(tx, shop, '13:00', '18:00', ['민지']);
      await tx.insert(slots).values(testSlot(shop, '10:00', '11:00'));
      const slot = (start: string, end: string, extra: Partial<typeof slots.$inferInsert> = {}) =>
        violated(tx, (t) => t.insert(slots).values(testSlot(shop, start, end, extra)));

      expect(await slot('10:00', '11:00', { status: 'scheduled' })).toBe(
        'slots_same_menu_start_unique',
      );
      // 다른 서비스는 같은 시각에 올릴 수 있다(겹쳐도 된다)
      expect(await slot('10:00', '11:00', { menuId: otherMenu })).toBeNull();
      expect(
        await slot('10:00', '11:00', {
          status: 'closed',
          closeReason: 'other_channel',
          closedAt: at('09:00'),
        }),
      ).toBeNull();
      expect(await slot('14:00', '15:00', { windowId })).toBeNull();
      expect(await slot('14:00', '15:00', { windowId })).toBeNull();
    });
  });

  it('끝이 시작보다 이른 시간대·매물은 트리거가 아니라 시간 순서 check 제약이 막는다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      await insertWindow(tx, shop, '13:00', '18:00');
      expect(
        await violated(tx, (t) => t.insert(slotWindows).values(windowRow(shop, '20:00', '19:00'))),
      ).toBe('slot_windows_time_order_check');
      expect(
        await violated(tx, (t) =>
          t.insert(slots).values({
            ...testSlot(shop, '14:00', '15:00'),
            startAt: at('15:00'),
            endAt: at('14:00'),
          }),
        ),
      ).toBe('slots_time_order_check');
    });
  });

  it('시간대에 올린 서비스는 메뉴당 한 번, 할인율 10~50', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const windowId = await insertWindow(tx, shop, '13:00', '18:00');
      const menu = {
        windowId,
        menuId: shop.menuId,
        serviceType: 'cut',
        menuName: '커트',
        listPrice: 20000,
        durationMinutes: 60,
        discountRate: 30,
        salePrice: 14000,
      } satisfies typeof slotWindowMenus.$inferInsert;
      await tx.insert(slotWindowMenus).values(menu);

      expect(await violated(tx, (t) => t.insert(slotWindowMenus).values(menu))).toBe(
        'slot_window_menus_window_id_menu_id_unique',
      );
      const second = await createTestShop(tx, { status: 'approved' });
      const otherWindow = await insertWindow(tx, second, '13:00', '18:00');
      expect(
        await violated(tx, (t) =>
          t
            .insert(slotWindowMenus)
            .values({ ...menu, windowId: otherWindow, menuId: second.menuId, discountRate: 60 }),
        ),
      ).toBe('slot_window_menus_discount_rate_check');
    });
  });
});
