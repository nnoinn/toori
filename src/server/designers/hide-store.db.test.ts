// 디자이너 숨기기·다시 보이게(S-414, DESIGNER-03)를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// 메뉴가 같이 숨겨지는지, [모두 마감]이 이 디자이너의 판매 전 매물만 마감하는지, 예약·결제 중인 매물은 남는지 본다.
// 기댓값의 근거: docs/stage3-spec.md S-414 '숨기기', 부분 마감 규칙(S-210)

import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import {
  designers,
  menus,
  shops,
  slots,
  slotWindowBlocks,
  slotWindowMenus,
  slotWindows,
} from '@/db/schema';
import { acquireWindowHold } from '@/server/slot-windows/hold-store';

import {
  createTestCustomer,
  createTestDesigner,
  createTestShop,
  type TestShop,
  testSlot,
} from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../tests/db/test-db';
import {
  hideDesignerInDb,
  previewHideInDb,
  showDesignerFailure,
  showDesignerInDb,
} from './hide-store';

afterAll(closeTestDb);

const at = (hm: string) => new Date(`2026-11-01T${hm}:00+09:00`);
const NOW = at('12:00');

type Designer = { designerName: string | null; designerId: string | null };
const NOBODY: Designer = { designerName: null, designerId: null };

async function addDesigner(
  tx: TestTx,
  shopId: string,
  name: string,
  extra: Partial<typeof designers.$inferInsert> = {},
) {
  return { designerName: name, designerId: await createTestDesigner(tx, shopId, name, extra) };
}

async function addMenu(
  tx: TestTx,
  shop: TestShop,
  name: string,
  designer: Designer,
  hiddenAt: Date | null = null,
) {
  const [row] = await tx
    .insert(menus)
    .values({
      shopId: shop.shopId,
      serviceType: 'cut',
      name,
      listPrice: 20_000,
      durationMinutes: 60,
      sortOrder: 1,
      hiddenAt,
      ...designer,
    })
    .returning({ id: menus.id });
  return row.id;
}

/** 서비스 여러 개(메뉴 id와 디자이너)가 든 시간대. 기본은 게시중. 시간대 id를 돌려준다 */
async function addWindow(
  tx: TestTx,
  shop: TestShop,
  start: string,
  end: string,
  services: { menuId: string; designer: Designer }[],
) {
  const [window] = await tx
    .insert(slotWindows)
    .values({
      shopId: shop.shopId,
      startAt: at(start),
      endAt: at(end),
      publishAt: new Date('2026-10-30T10:00:00+09:00'),
      status: 'published',
      createdBy: shop.createdBy,
    })
    .returning({ id: slotWindows.id });
  await tx.insert(slotWindowMenus).values(
    services.map(({ menuId, designer }) => ({
      windowId: window.id,
      menuId,
      serviceType: 'cut',
      menuName: '커트',
      listPrice: 20_000,
      durationMinutes: 60,
      discountRate: 30,
      salePrice: 14_000,
      ...designer,
    })),
  );
  return window.id;
}

async function windowState(tx: TestTx, id: string) {
  const [row] = await tx
    .select({
      status: slotWindows.status,
      closeReason: slotWindows.closeReason,
      closedAt: slotWindows.closedAt,
    })
    .from(slotWindows)
    .where(eq(slotWindows.id, id));
  return row;
}

const blocksOf = (tx: TestTx, windowId: string) =>
  tx
    .select({
      name: slotWindowBlocks.designerName,
      id: slotWindowBlocks.designerId,
      start: slotWindowBlocks.startAt,
      end: slotWindowBlocks.endAt,
      createdBy: slotWindowBlocks.createdBy,
    })
    .from(slotWindowBlocks)
    .where(eq(slotWindowBlocks.windowId, windowId));

/** 그 샵의 매물 이름·상태·사유를 시작 순으로 */
const slotStates = async (tx: TestTx, shop: TestShop) =>
  (
    await tx
      .select({ name: slots.menuName, status: slots.status, reason: slots.closeReason })
      .from(slots)
      .where(eq(slots.shopId, shop.shopId))
      .orderBy(slots.startAt)
  ).map((row) => [row.name, row.status, row.reason]);

const menuStates = async (tx: TestTx, shop: TestShop) =>
  new Map(
    (
      await tx
        .select({ name: menus.name, hiddenAt: menus.hiddenAt })
        .from(menus)
        .where(eq(menus.shopId, shop.shopId))
    ).map((row) => [row.name, row.hiddenAt]),
  );

/**
 * 그만둔 민지와 남은 수진이 있는 샵. 지금은 12시다.
 * - 메뉴: 민지 커트(보임), 민지 옛 커트(이미 숨김), 수진 커트, 샵의 기본 커트(정하지 않음)
 * - 시간대: 민지만 14~16시, 민지·수진 16~18시, 민지·정하지 않음 18~20시, 수진만 14~16시, 끝난 민지 08~11시
 */
async function leavingDesigner(tx: TestTx) {
  const shop = await createTestShop(tx, { status: 'approved' });
  const { customerId } = await createTestCustomer(tx);
  const windowCustomer = await createTestCustomer(tx);
  const minji = await addDesigner(tx, shop.shopId, '민지', {
    title: '실장',
    intro: '펌 10년',
    photoPath: `${shop.shopId}/minji.jpg`,
  });
  const sujin = await addDesigner(tx, shop.shopId, '수진', { sortOrder: 1 });
  const minjiMenu = await addMenu(tx, shop, '민지 커트', minji);
  await addMenu(tx, shop, '민지 옛 커트', minji, at('08:00'));
  const sujinMenu = await addMenu(tx, shop, '수진 커트', sujin);

  const listing = (
    menuName: string,
    start: string,
    end: string,
    extra: Partial<typeof slots.$inferInsert> = {},
  ) => testSlot(shop, start, end, { menuName, ...minji, ...extra });
  await tx.insert(slots).values([
    listing('시작 지남', '09:00', '10:00'),
    listing('지난 예약', '11:00', '11:30', { status: 'reserved' }),
    listing('예약됨', '13:00', '14:00', { status: 'reserved' }),
    listing('게시중', '14:00', '15:00'),
    listing('게시예정', '15:00', '16:00', { status: 'scheduled', publishAt: at('12:30') }),
    listing('결제 중', '16:00', '17:00', {
      holdCustomerId: customerId,
      holdExpiresAt: at('12:10'),
    }),
    listing('정하지 않음', '17:00', '18:00', NOBODY),
    listing('수진 매물', '18:00', '19:00', sujin),
  ]);

  const byMinji = { menuId: minjiMenu, designer: minji };
  const bySujin = { menuId: sujinMenu, designer: sujin };
  const byNobody = { menuId: shop.menuId, designer: NOBODY };
  const windows = {
    ended: await addWindow(tx, shop, '08:00', '11:00', [byMinji]),
    minjiOnly: await addWindow(tx, shop, '14:00', '16:00', [byMinji]),
    sujinOnly: await addWindow(tx, shop, '14:00', '16:00', [bySujin]),
    together: await addWindow(tx, shop, '16:00', '18:00', [byMinji, bySujin]),
    withNobody: await addWindow(tx, shop, '18:00', '20:00', [byMinji, byNobody]),
  };
  // 민지만 든 시간대에서 다른 손님이 결제 중인 칸. 한 시술 매물과 따로 세고, 시간대를 마감해도 남는다
  await tx.insert(slots).values(
    listing('시간대 안 결제 중', '14:30', '15:30', {
      windowId: windows.minjiOnly,
      holdCustomerId: windowCustomer.customerId,
      holdExpiresAt: at('12:10'),
    }),
  );
  return { shop, customerId, minji, sujin, minjiMenu, sujinMenu, windows };
}

const OPEN = { status: 'published', closeReason: null, closedAt: null };
const HIDDEN_CLOSE = { status: 'closed', closeReason: 'designer_hidden', closedAt: NOW };
const UNTOUCHED_SLOTS = [
  ['시작 지남', 'published', null],
  ['지난 예약', 'reserved', null],
  ['예약됨', 'reserved', null],
  ['게시중', 'published', null],
  ['시간대 안 결제 중', 'published', null],
  ['게시예정', 'scheduled', null],
  ['결제 중', 'published', null],
  ['정하지 않음', 'published', null],
  ['수진 매물', 'published', null],
];

describeDb('디자이너 숨기기·다시 보이게 (S-414, 실제 DB)', () => {
  it('[모두 마감]으로 숨기면 메뉴를 같이 숨기고 이 디자이너의 판매 전 매물·시간대만 디자이너 숨김으로 마감하고, 예약·결제 중인 매물은 남긴다', async () => {
    await withRollback(async (tx) => {
      const { shop, minji, windows } = await leavingDesigner(tx);
      const target = { shopId: shop.shopId, designerId: minji.designerId };
      const counts = {
        menus: 1,
        closedSlots: 2,
        closedWindows: 2,
        trimmedWindows: 1,
        holdingSlots: 1,
        reserved: 1,
      };

      // 미리보기는 같은 수를 알려 주고 아무것도 바꾸지 않는다
      expect.soft(await previewHideInDb(tx, target, NOW)).toEqual({ ok: true, data: counts });
      expect.soft(await slotStates(tx, shop)).toEqual(UNTOUCHED_SLOTS);
      expect.soft(await windowState(tx, windows.minjiOnly)).toEqual(OPEN);
      expect.soft((await menuStates(tx, shop)).get('민지 커트')).toBeNull();

      expect
        .soft(
          await hideDesignerInDb(tx, {
            ...target,
            listings: 'close',
            hiddenBy: shop.createdBy,
            now: NOW,
          }),
        )
        .toEqual({ ok: true, data: { ...counts, photoPath: `${shop.shopId}/minji.jpg` } });

      const [designer] = await tx
        .select()
        .from(designers)
        .where(eq(designers.id, minji.designerId));
      // 사진만 비운다. 이름·직급·소개는 다시 보이게 할 때 쓴다
      expect.soft(designer).toMatchObject({
        name: '민지',
        title: '실장',
        intro: '펌 10년',
        photoPath: null,
        hiddenAt: NOW,
      });
      // 이미 숨긴 메뉴는 숨긴 시각이 그대로이고 다른 디자이너의 메뉴는 보인다
      expect.soft(await menuStates(tx, shop)).toEqual(
        new Map([
          ['커트', null],
          ['민지 커트', NOW],
          ['민지 옛 커트', at('08:00')],
          ['수진 커트', null],
        ]),
      );
      expect.soft(await slotStates(tx, shop)).toEqual([
        ['시작 지남', 'published', null],
        ['지난 예약', 'reserved', null],
        ['예약됨', 'reserved', null],
        ['게시중', 'closed', 'designer_hidden'],
        ['시간대 안 결제 중', 'published', null],
        ['게시예정', 'closed', 'designer_hidden'],
        ['결제 중', 'published', null],
        ['정하지 않음', 'published', null],
        ['수진 매물', 'published', null],
      ]);
      expect.soft(await windowState(tx, windows.ended)).toEqual(OPEN);
      expect.soft(await windowState(tx, windows.minjiOnly)).toEqual(HIDDEN_CLOSE);
      expect.soft(await windowState(tx, windows.sujinOnly)).toEqual(OPEN);
      expect.soft(await windowState(tx, windows.together)).toEqual(OPEN);
      // 🟡 정하지 않은 서비스는 부분 마감처럼 같이 막혀서, 남는 서비스가 없는 시간대는 마감된다
      expect.soft(await windowState(tx, windows.withNobody)).toEqual(HIDDEN_CLOSE);
      expect.soft(await blocksOf(tx, windows.together)).toEqual([
        {
          name: '민지',
          id: minji.designerId,
          start: at('16:00'),
          end: at('18:00'),
          createdBy: shop.createdBy,
        },
      ]);
    });
  });

  it('다른 디자이너와 같이 든 시간대는 숨긴 디자이너의 서비스만 예약할 수 없다', async () => {
    await withRollback(async (tx) => {
      const { shop, customerId, minji, minjiMenu, sujinMenu, windows } = await leavingDesigner(tx);
      // 결제 중인 매물이 있는 손님은 다른 매물을 잡지 못하므로 홀딩을 비운다
      await tx
        .update(slots)
        .set({ holdCustomerId: null, holdExpiresAt: null })
        .where(eq(slots.holdCustomerId, customerId));
      await hideDesignerInDb(tx, {
        shopId: shop.shopId,
        designerId: minji.designerId,
        listings: 'close',
        hiddenBy: shop.createdBy,
        now: NOW,
      });

      const hold = (menuId: string) =>
        acquireWindowHold(tx, {
          windowId: windows.together,
          menuId,
          startAt: at('16:00'),
          customerId,
          now: NOW,
        });
      expect.soft(await hold(minjiMenu)).toEqual({ ok: false, code: 'TIME_TAKEN' });
      expect.soft(await hold(sujinMenu)).toMatchObject({ ok: true });
    });
  });

  it('[그대로 두기]로 숨기면 메뉴만 숨기고 매물과 시간대는 하나도 건드리지 않는다', async () => {
    await withRollback(async (tx) => {
      const { shop, minji, windows } = await leavingDesigner(tx);
      expect
        .soft(
          await hideDesignerInDb(tx, {
            shopId: shop.shopId,
            designerId: minji.designerId,
            listings: 'keep',
            hiddenBy: shop.createdBy,
            now: NOW,
          }),
        )
        .toMatchObject({
          ok: true,
          data: { menus: 1, closedSlots: 0, closedWindows: 0, trimmedWindows: 0 },
        });
      expect.soft((await menuStates(tx, shop)).get('민지 커트')).toEqual(NOW);
      expect.soft(await slotStates(tx, shop)).toEqual(UNTOUCHED_SLOTS);
      for (const id of Object.values(windows)) {
        expect.soft(await windowState(tx, id)).toEqual(OPEN);
        expect.soft(await blocksOf(tx, id)).toEqual([]);
      }
    });
  });

  it('전에 부분 마감으로 막은 시간과 합쳐 남는 서비스가 없으면 시간대를 마감하고, 이미 다 막혀 있으면 그대로 둔다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const minji = await addDesigner(tx, shop.shopId, '민지');
      const sujin = await addDesigner(tx, shop.shopId, '수진');
      const services = [
        { menuId: await addMenu(tx, shop, '민지 커트', minji), designer: minji },
        { menuId: await addMenu(tx, shop, '수진 커트', sujin), designer: sujin },
      ];
      const sujinGone = await addWindow(tx, shop, '14:00', '16:00', services);
      const minjiGone = await addWindow(tx, shop, '16:00', '18:00', services);
      await tx.insert(slotWindowBlocks).values([
        {
          windowId: sujinGone,
          startAt: at('14:00'),
          endAt: at('16:00'),
          createdBy: shop.createdBy,
          ...sujin,
        },
        {
          windowId: minjiGone,
          startAt: at('16:00'),
          endAt: at('18:00'),
          createdBy: shop.createdBy,
          ...minji,
        },
      ]);

      expect
        .soft(
          await hideDesignerInDb(tx, {
            shopId: shop.shopId,
            designerId: minji.designerId,
            listings: 'close',
            hiddenBy: shop.createdBy,
            now: NOW,
          }),
        )
        .toMatchObject({ ok: true, data: { closedWindows: 1, trimmedWindows: 0 } });
      expect.soft(await windowState(tx, sujinGone)).toEqual(HIDDEN_CLOSE);
      expect.soft(await windowState(tx, minjiGone)).toEqual(OPEN);
      expect.soft(await blocksOf(tx, minjiGone)).toHaveLength(1);
    });
  });

  it('다른 샵 디자이너와 이미 숨긴 디자이너는 숨기지 못하고 아무것도 바뀌지 않는다', async () => {
    await withRollback(async (tx) => {
      const { shop, minji, windows } = await leavingDesigner(tx);
      const mine = await createTestShop(tx);
      const gone = await addDesigner(tx, mine.shopId, '예전 디자이너', { hiddenAt: at('08:00') });

      for (const designerId of [minji.designerId, gone.designerId]) {
        const target = { shopId: mine.shopId, designerId };
        expect.soft(await previewHideInDb(tx, target, NOW)).toMatchObject({
          ok: false,
          error: { code: 'DESIGNER_NOT_FOUND' },
        });
        expect
          .soft(
            await hideDesignerInDb(tx, {
              ...target,
              listings: 'close',
              hiddenBy: mine.createdBy,
              now: NOW,
            }),
          )
          .toMatchObject({ ok: false, error: { code: 'DESIGNER_NOT_FOUND' } });
      }
      expect.soft(await slotStates(tx, shop)).toEqual(UNTOUCHED_SLOTS);
      expect.soft(await windowState(tx, windows.minjiOnly)).toEqual(OPEN);
      const rows = await tx
        .select({ name: designers.name, hiddenAt: designers.hiddenAt })
        .from(designers)
        .innerJoin(shops, eq(shops.id, designers.shopId))
        .where(eq(designers.id, minji.designerId));
      expect.soft(rows).toEqual([{ name: '민지', hiddenAt: null }]);
    });
  });

  it('다시 보이게 하면 목록 맨 뒤로 오고 메뉴와 마감한 매물은 그대로이고, 보이는 디자이너·다른 샵이면 찾지 못한다', async () => {
    await withRollback(async (tx) => {
      const { shop, minji, sujin } = await leavingDesigner(tx);
      const target = { shopId: shop.shopId, designerId: minji.designerId };
      const other = await createTestShop(tx);
      await hideDesignerInDb(tx, {
        ...target,
        listings: 'close',
        hiddenBy: shop.createdBy,
        now: NOW,
      });
      const closed = await slotStates(tx, shop);

      for (const wrong of [
        { ...target, designerId: sujin.designerId },
        { ...target, shopId: other.shopId },
      ]) {
        expect.soft(await showDesignerInDb(tx, wrong)).toMatchObject({
          ok: false,
          error: { code: 'DESIGNER_NOT_FOUND' },
        });
      }
      expect.soft(await showDesignerInDb(tx, target)).toEqual({ ok: true, data: null });

      const rows = await tx
        .select({ name: designers.name, hiddenAt: designers.hiddenAt })
        .from(designers)
        .where(eq(designers.shopId, shop.shopId))
        .orderBy(designers.sortOrder);
      expect.soft(rows).toEqual([
        { name: '수진', hiddenAt: null },
        { name: '민지', hiddenAt: null },
      ]);
      expect.soft((await menuStates(tx, shop)).get('민지 커트')).toEqual(NOW);
      expect.soft(await slotStates(tx, shop)).toEqual(closed);
    });
  });

  it('그사이 같은 이름의 디자이너를 더했으면 다시 보이게 하지 못하고 NAME_TAKEN으로 알려 준다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const gone = await addDesigner(tx, shop.shopId, '민지', { hiddenAt: at('08:00') });
      await addDesigner(tx, shop.shopId, '민지');

      const error = await tx
        .transaction((inner) =>
          showDesignerInDb(inner, { shopId: shop.shopId, designerId: gone.designerId }),
        )
        .catch((caught: unknown) => caught);
      expect.soft(showDesignerFailure(error)).toMatchObject({ code: 'NAME_TAKEN' });
      expect.soft(() => showDesignerFailure(new Error('다른 오류'))).toThrow('다른 오류');
    });
  });
});
