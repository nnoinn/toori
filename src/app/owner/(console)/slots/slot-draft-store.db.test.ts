// 매물 등록 ①② 검증이 메뉴·시각·겹침을 약속대로 막는지 실제 DB로 본다(O4, S-204·S-209·S-110).
// TEST_DATABASE_URL이 있을 때만 돈다(PR 자동 검사). docs/tech-guide.md 3-4 "DB 테스트"

import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { menus, shops, slots, slotWindowMenus, slotWindows } from '@/db/schema';

import {
  createTestShop,
  designerNamed,
  ownerScope,
  testSlot,
} from '../../../../../tests/db/fixtures';
import {
  closeTestDb,
  describeDb,
  type TestTx,
  withRollback,
} from '../../../../../tests/db/test-db';
import {
  selectBusyItems,
  selectBusyRanges,
  SLOT_DRAFT_ERRORS,
  validateSlotDraft,
} from './slot-draft-store';

afterAll(closeTestDb);

// 매물 날짜(2026-11-01, testSlot) 전날 낮. 11/01 전체가 48시간 안이다
const now = new Date('2026-10-31T12:00:00+09:00');
const at = (hm: string) => new Date(`2026-11-01T${hm}:00+09:00`).toISOString();

/** 같은 묶음의 예약이 있는 시간 / 같은 서비스를 같은 시각에 또 올림 */
const RESERVED = {
  ok: false,
  error: { code: 'SLOT_OVERLAP', message: SLOT_DRAFT_ERRORS.SLOT_RESERVED_TIME },
};
const SAME_MENU = {
  ok: false,
  error: { code: 'SLOT_OVERLAP', message: SLOT_DRAFT_ERRORS.SLOT_SAME_MENU_START },
};

/** 그 샵에 1시간짜리 메뉴를 하나 더한다. 이름이 없으면 디자이너를 정하지 않은 메뉴다 */
async function addMenu(tx: TestTx, shopId: string, name: string, designer: string | null) {
  const [row] = await tx
    .insert(menus)
    .values({
      shopId,
      serviceType: 'cut',
      name,
      listPrice: 20000,
      durationMinutes: 60,
      sortOrder: 1,
      ...(await designerNamed(tx, shopId, designer)),
    })
    .returning({ id: menus.id });
  return row.id;
}

describeDb('매물 등록 ①② 검증 (실제 DB)', () => {
  it('고른 메뉴로 끝 시각을 계산하고 메뉴 값을 돌려준다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const result = await validateSlotDraft(
        tx,
        ownerScope(shop.shopId),
        { menuId: shop.menuId, startAt: at('14:00') },
        now,
      );
      expect(result).toEqual({
        ok: true,
        data: {
          menu: expect.objectContaining({ id: shop.menuId, name: '커트', durationMinutes: 60 }),
          start: new Date(at('14:00')),
          end: new Date(at('15:00')),
        },
      });
    });
  });

  it('겹치는 시각에도 올릴 수 있고, 예약이 있는 시간과 같은 서비스·같은 시작 시각만 막는다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      await tx
        .insert(slots)
        .values([
          testSlot(shop, '10:00', '11:00'),
          testSlot(shop, '12:00', '13:00', { status: 'reserved' }),
          testSlot(shop, '14:00', '15:00', { status: 'closed' }),
          testSlot(shop, '16:00', '17:00', { status: 'cancelled' }),
        ]);
      const draft = (startAt: string) =>
        validateSlotDraft(tx, ownerScope(shop.shopId), { menuId: shop.menuId, startAt }, now);

      expect((await draft(at('10:30'))).ok).toBe(true);
      expect(await draft(at('10:00'))).toMatchObject(SAME_MENU);
      expect(await draft(at('11:30'))).toMatchObject(RESERVED);
      expect(await draft(at('12:30'))).toMatchObject(RESERVED);
      // 끝 시각에 바로 이어지면 괜찮다
      expect((await draft(at('11:00'))).ok).toBe(true);
      expect((await draft(at('14:00'))).ok).toBe(true);
      expect((await draft(at('16:00'))).ok).toBe(true);

      expect(
        await selectBusyRanges(tx, shop.shopId, new Date(at('09:00')), new Date(at('18:00'))),
      ).toEqual([
        { start: new Date(at('10:00')), end: new Date(at('11:00')) },
        { start: new Date(at('12:00')), end: new Date(at('13:00')) },
      ]);
    });
  });

  it('디자이너가 다르면 예약이 있는 시간에도 올릴 수 있다. 디자이너를 정하지 않은 메뉴는 모든 예약과 묶인다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const { shopId } = shop;
      const minji = await designerNamed(tx, shopId, '민지');
      const [minjiMenu, jisuMenu, blankMenu] = [
        await addMenu(tx, shopId, '민지 커트', '민지'),
        await addMenu(tx, shopId, '지수 커트', '지수'),
        await addMenu(tx, shopId, '커트', null),
      ];
      const [window] = await tx
        .insert(slotWindows)
        .values({
          shopId,
          startAt: new Date(at('14:00')),
          endAt: new Date(at('18:00')),
          publishAt: new Date('2026-10-30T10:00:00+09:00'),
          status: 'published',
          createdBy: shop.createdBy,
        })
        .returning({ id: slotWindows.id });
      await tx.insert(slots).values([
        testSlot(shop, '10:00', '11:00', { status: 'reserved', ...minji }),
        // 시간대에서 손님이 골라 예약한 매물
        testSlot(shop, '14:00', '15:00', { status: 'reserved', windowId: window.id, ...minji }),
      ]);
      const draft = (menuId: string, startAt: string) =>
        validateSlotDraft(tx, ownerScope(shopId), { menuId, startAt }, now);

      for (const start of [at('10:30'), at('14:30')]) {
        expect(await draft(minjiMenu, start)).toMatchObject(RESERVED);
        expect((await draft(jisuMenu, start)).ok).toBe(true);
        expect(await draft(blankMenu, start)).toMatchObject(RESERVED);
      }
    });
  });

  it('화면에 넘기는 매물: 매물의 이름·예약 여부·디자이너와, 시간대에 담은 서비스마다의 디자이너를 준다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const { shopId } = shop;
      const minji = await designerNamed(tx, shopId, '민지');
      const jisu = await designerNamed(tx, shopId, '지수');
      const [window, closed] = await tx
        .insert(slotWindows)
        .values(
          ['published', 'closed'].map((status) => ({
            shopId,
            startAt: new Date(at('13:00')),
            endAt: new Date(at('18:00')),
            publishAt: new Date('2026-10-30T10:00:00+09:00'),
            status,
            createdBy: shop.createdBy,
          })),
        )
        .returning({ id: slotWindows.id });
      const service = (windowId: string, menuId: string, designer: typeof minji) => ({
        windowId,
        menuId,
        serviceType: 'cut',
        menuName: '커트',
        listPrice: 20000,
        durationMinutes: 60,
        discountRate: 30,
        salePrice: 14000,
        ...designer,
      });
      await tx
        .insert(slotWindowMenus)
        .values([
          service(window.id, await addMenu(tx, shopId, '민지 커트', '민지'), minji),
          service(window.id, await addMenu(tx, shopId, '지수 커트', '지수'), jisu),
          service(closed.id, shop.menuId, minji),
        ]);
      const [mine] = await tx
        .insert(slots)
        .values([
          testSlot(shop, '10:00', '11:00'),
          testSlot(shop, '12:00', '13:00', { status: 'reserved', menuName: '펌', ...minji }),
          testSlot(shop, '14:00', '15:00', { status: 'reserved', windowId: window.id, ...jisu }),
          testSlot(shop, '16:00', '17:00', { status: 'closed' }),
        ])
        .returning({ id: slots.id });
      const range = (start: string, end: string) => ({
        start: new Date(at(start)),
        end: new Date(at(end)),
      });

      const items = await selectBusyItems(
        tx,
        shopId,
        new Date(at('09:00')),
        new Date(at('20:00')),
        { excludeSlotId: mine.id },
      );
      const { menuId } = shop;
      expect(items).toEqual([
        {
          ...range('12:00', '13:00'),
          kind: 'slot',
          reserved: true,
          menuId,
          name: '펌',
          designerIds: [minji.designerId],
        },
        {
          ...range('13:00', '18:00'),
          kind: 'window',
          reserved: false,
          menuId: null,
          name: null,
          designerIds: expect.arrayContaining([minji.designerId, jisu.designerId]),
        },
        {
          ...range('14:00', '15:00'),
          kind: 'window_slot',
          reserved: true,
          menuId,
          name: '커트',
          designerIds: [jisu.designerId],
        },
      ]);
    });
  });

  it('시간대 매물(#308)과 겹치는 시각에도 올릴 수 있다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const windowRow = (start: string, end: string, status: string) => ({
        shopId: shop.shopId,
        startAt: new Date(at(start)),
        endAt: new Date(at(end)),
        publishAt: new Date('2026-10-30T10:00:00+09:00'),
        status,
        createdBy: shop.createdBy,
      });
      await tx
        .insert(slotWindows)
        .values([
          windowRow('10:00', '12:00', 'published'),
          windowRow('13:00', '14:00', 'scheduled'),
          windowRow('15:00', '17:00', 'closed'),
        ]);
      await tx.insert(slots).values(testSlot(shop, '12:00', '13:00'));
      const draft = (startAt: string) =>
        validateSlotDraft(tx, ownerScope(shop.shopId), { menuId: shop.menuId, startAt }, now);

      expect((await draft(at('11:30'))).ok).toBe(true);
      expect((await draft(at('13:00'))).ok).toBe(true);
      expect((await draft(at('15:00'))).ok).toBe(true);
      // 매물과 시간대를 시작 순서로 같이 돌려준다
      expect(
        await selectBusyRanges(tx, shop.shopId, new Date(at('09:00')), new Date(at('18:00'))),
      ).toEqual([
        { start: new Date(at('10:00')), end: new Date(at('12:00')) },
        { start: new Date(at('12:00')), end: new Date(at('13:00')) },
        { start: new Date(at('13:00')), end: new Date(at('14:00')) },
      ]);
    });
  });

  it('매물 수정(O10)에서는 고치는 매물 자신과 겹쳐도 된다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const [mine, next] = await tx
        .insert(slots)
        .values([
          testSlot(shop, '10:00', '11:00'),
          testSlot(shop, '12:00', '13:00', { status: 'reserved' }),
        ])
        .returning();
      const draft = (startAt: string) =>
        validateSlotDraft(tx, ownerScope(shop.shopId), { menuId: shop.menuId, startAt }, now, {
          excludeSlotId: mine.id,
        });

      // 할인율만 고치면 시작 시각이 그대로다. 자기 자신을 '같은 서비스·같은 시각'으로 보지 않는다
      expect((await draft(at('10:00'))).ok).toBe(true);
      expect((await draft(at('10:30'))).ok).toBe(true);
      // 다른 예약과는 여전히 겹치면 안 된다
      expect(await draft(at('11:30'))).toMatchObject(RESERVED);
      expect(
        await selectBusyRanges(tx, shop.shopId, new Date(at('09:00')), new Date(at('18:00')), {
          excludeSlotId: mine.id,
        }),
      ).toEqual([{ start: next.startAt, end: next.endAt }]);
    });
  });

  it('다른 샵 매물과는 겹쳐도 된다', async () => {
    await withRollback(async (tx) => {
      const mine = await createTestShop(tx);
      const other = await createTestShop(tx);
      await tx.insert(slots).values(testSlot(other, '10:00', '11:00'));
      const result = await validateSlotDraft(
        tx,
        ownerScope(mine.shopId),
        { menuId: mine.menuId, startAt: at('10:00') },
        now,
      );
      expect(result.ok).toBe(true);
    });
  });

  it('다른 샵 메뉴, 숨긴 메뉴, 지금 업종에 없는 메뉴는 고를 수 없다', async () => {
    await withRollback(async (tx) => {
      const mine = await createTestShop(tx);
      const other = await createTestShop(tx);
      const draft = (menuId: string) =>
        validateSlotDraft(tx, ownerScope(mine.shopId), { menuId, startAt: at('10:00') }, now);

      expect(await draft(other.menuId)).toMatchObject({ error: { code: 'MENU_NOT_FOUND' } });

      await tx.update(shops).set({ category: 'nail_lash' }).where(eq(shops.id, mine.shopId));
      expect(await draft(mine.menuId)).toMatchObject({ error: { code: 'MENU_NOT_FOUND' } });

      await tx.update(shops).set({ category: 'hair' }).where(eq(shops.id, mine.shopId));
      await tx.update(menus).set({ hiddenAt: now }).where(eq(menus.id, mine.menuId));
      expect(await draft(mine.menuId)).toMatchObject({ error: { code: 'MENU_NOT_FOUND' } });
    });
  });

  it('영업시간을 입력한 요일은 영업시간 안에 끝나야 하고, 쉬는 날은 막는다', async () => {
    await withRollback(async (tx) => {
      // 2026-11-01은 일요일
      const shop = await createTestShop(tx, {
        businessHours: [{ weekday: 0, open: '10:00', close: '20:00' }],
      });
      const draft = (startAt: string) =>
        validateSlotDraft(tx, ownerScope(shop.shopId), { menuId: shop.menuId, startAt }, now);

      expect((await draft(at('10:00'))).ok).toBe(true);
      expect((await draft(at('19:00'))).ok).toBe(true);
      expect(await draft(at('19:30'))).toMatchObject({ error: { code: 'OUTSIDE_HOURS' } });
      expect(await draft(at('09:30'))).toMatchObject({ error: { code: 'OUTSIDE_HOURS' } });

      await tx
        .update(shops)
        .set({ businessHours: [{ weekday: 0, closed: true }] })
        .where(eq(shops.id, shop.shopId));
      expect(await draft(at('12:00'))).toMatchObject({ error: { code: 'CLOSED_DAY' } });
    });
  });

  it('지난 시각, 14일 밖, 단위가 안 맞는 시각, 모양이 틀린 입력은 막는다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const draft = (startAt: unknown) =>
        validateSlotDraft(tx, ownerScope(shop.shopId), { menuId: shop.menuId, startAt }, now);

      expect(await draft('2026-10-31T02:00:00.000Z')).toMatchObject({ error: { code: 'PAST' } });
      // 14일 안(S-205)이면 받고, 지금(10/31 12:00)부터 14일을 30분 넘기면 막는다
      expect((await draft('2026-11-02T04:00:00.000Z')).ok).toBe(true);
      expect(await draft('2026-11-14T03:30:00.000Z')).toMatchObject({ error: { code: 'TOO_FAR' } });
      expect(await draft(at('10:05'))).toMatchObject({ error: { code: 'NOT_ON_STEP' } });
      expect(await draft('내일 10시')).toMatchObject({ error: { code: 'INVALID_INPUT' } });
    });
  });
});
