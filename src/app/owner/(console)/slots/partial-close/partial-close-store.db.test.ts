// 부분 마감 미리보기가 내 샵의 판매 전 매물·시간대를 읽어 마감·막기·남기기를 약속대로 나누는지, 마감하면 그대로 저장되는지
// 실제 DB로 본다(S-210, #707).
// 기댓값은 docs/stage3-spec.md S-210(마감되는 것·시간대 매물·남기는 것)에서 가져온다.
// TEST_DATABASE_URL이 있을 때만 돈다(PR 자동 검사). docs/tech-guide.md 3-4 "DB 테스트"

import { eq, inArray } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { menus, slots, slotWindowBlocks, slotWindowMenus, slotWindows } from '@/db/schema';

import {
  createTestCustomer,
  createTestDesigner,
  createTestShop,
  designerNamed,
  designerScope,
  type TestShop,
  testSlot,
  ownerScope,
} from '../../../../../../tests/db/fixtures';
import {
  closeTestDb,
  describeDb,
  type TestTx,
  withRollback,
} from '../../../../../../tests/db/test-db';
import { partialCloseInDb, previewPartialCloseInDb } from './partial-close-store';

afterAll(closeTestDb);

// 매물 날짜(2026-11-01, testSlot) 전날 낮
const now = new Date('2026-10-31T12:00:00+09:00');
const at = (hm: string) => new Date(`2026-11-01T${hm}:00+09:00`);
const chosen = (from: string, to: string, designers: string[] = []) => ({
  ranges: [{ startAt: at(from).toISOString(), endAt: at(to).toISOString() }],
  designers,
});

/**
 * 시간대 하나와 담은 서비스(이름·디자이너). 한 시간대에 같은 메뉴는 한 번만 담을 수 있어서(window_id·menu_id 유일)
 * 첫 서비스는 샵의 기본 메뉴를 쓰고, 다음 서비스부터는 메뉴를 새로 만든다
 */
async function addWindow(
  tx: TestTx,
  shop: TestShop,
  input: { from: string; to: string; menus: { name: string; designerName: string | null }[] },
) {
  const [row] = await tx
    .insert(slotWindows)
    .values({
      shopId: shop.shopId,
      startAt: at(input.from),
      endAt: at(input.to),
      publishAt: new Date('2026-10-30T10:00:00+09:00'),
      status: 'published',
      createdBy: shop.createdBy,
    })
    .returning({ id: slotWindows.id });
  for (const [index, menu] of input.menus.entries()) {
    const menuId =
      index === 0
        ? shop.menuId
        : (
            await tx
              .insert(menus)
              .values({
                shopId: shop.shopId,
                serviceType: 'cut',
                name: menu.name,
                listPrice: 20000,
                durationMinutes: 60,
                sortOrder: index,
              })
              .returning({ id: menus.id })
          )[0].id;
    await tx.insert(slotWindowMenus).values({
      windowId: row.id,
      menuId,
      serviceType: 'cut',
      menuName: menu.name,
      ...(await designerNamed(tx, shop.shopId, menu.designerName)),
      listPrice: 20000,
      durationMinutes: 60,
      discountRate: 10,
      salePrice: 18000,
    });
  }
  return row.id;
}

describeDb('부분 마감 미리보기 (실제 DB)', () => {
  it('고른 시간과 겹치는 판매 전 한 시술 매물은 마감하고, 예약됨·결제 중은 남기고, 다른 샵·마감·겹치지 않는 매물은 넣지 않는다', async () => {
    // 한 샵의 판매 전·예약됨 매물끼리는 시간이 겹칠 수 없어서(slots_no_overlap) 12~15시를 고르고 한 시간씩 나눠 둔다.
    // 마감한 매물은 겹침에서 빠지므로 판매 중 매물과 같은 시간에 둔다
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const other = await createTestShop(tx);
      const customer = await createTestCustomer(tx);
      const [open, reserved, held, closed, apart, othersSlot] = await tx
        .insert(slots)
        .values([
          testSlot(shop, '12:00', '13:00'),
          testSlot(shop, '13:00', '14:00', { status: 'reserved' }),
          testSlot(shop, '14:00', '15:00', {
            holdCustomerId: customer.customerId,
            holdExpiresAt: new Date(now.getTime() + 5 * 60 * 1000),
          }),
          testSlot(shop, '12:00', '13:00', {
            status: 'closed',
            closeReason: 'other',
            closedAt: now,
          }),
          testSlot(shop, '15:00', '16:00'),
          testSlot(other, '13:00', '14:00'),
        ])
        .returning({ id: slots.id });

      const result = await previewPartialCloseInDb(
        tx,
        ownerScope(shop.shopId),
        chosen('12:00', '15:00'),
        now,
      );
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      const ids = (items: { id: string }[]) => items.map((item) => item.id);
      expect(ids(result.data.closeSlots)).toEqual([open.id]);
      expect(ids(result.data.keptReserved)).toEqual([reserved.id]);
      expect(ids(result.data.keptHolding)).toEqual([held.id]);
      const all = [
        ...result.data.closeSlots,
        ...result.data.keptReserved,
        ...result.data.keptHolding,
      ];
      expect(ids(all)).not.toContain(closed.id);
      expect(ids(all)).not.toContain(apart.id);
      expect(ids(all)).not.toContain(othersSlot.id);
    });
  });

  it('시간대는 고른 시간만 막고, 전체 시간을 덮고 모든 서비스가 막히면 시간대 마감으로 나눈다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const partly = await addWindow(tx, shop, {
        from: '12:00',
        to: '16:00',
        menus: [{ name: '커트', designerName: null }],
      });
      const whole = await addWindow(tx, shop, {
        from: '17:00',
        to: '18:00',
        menus: [{ name: '커트', designerName: null }],
      });

      const result = await previewPartialCloseInDb(
        tx,
        ownerScope(shop.shopId),
        {
          ranges: [
            { startAt: at('13:00').toISOString(), endAt: at('14:00').toISOString() },
            { startAt: at('17:00').toISOString(), endAt: at('18:00').toISOString() },
          ],
          designers: [],
        },
        now,
      );
      expect(result).toMatchObject({
        ok: true,
        data: {
          blockWindows: [
            {
              windowId: partly,
              ranges: [{ start: at('13:00'), end: at('14:00') }],
              designers: [null],
            },
          ],
          closeWindows: [{ id: whole }],
        },
      });
    });
  });

  it('디자이너를 고르면 그 디자이너와 이름이 빈 서비스만 막고, 막을 시간 안의 결제 중 칸은 남긴다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const customer = await createTestCustomer(tx);
      const kim = await createTestDesigner(tx, shop.shopId, '김');
      const windowId = await addWindow(tx, shop, {
        from: '12:00',
        to: '16:00',
        menus: [
          { name: '커트', designerName: '김' },
          { name: '펌', designerName: '이' },
        ],
      });
      const [held] = await tx
        .insert(slots)
        .values(
          testSlot(shop, '13:00', '14:00', {
            windowId,
            designerName: '김',
            designerId: kim,
            holdCustomerId: customer.customerId,
            holdExpiresAt: new Date(now.getTime() + 5 * 60 * 1000),
          }),
        )
        .returning({ id: slots.id });

      const result = await previewPartialCloseInDb(
        tx,
        ownerScope(shop.shopId),
        chosen('12:00', '16:00', [kim]),
        now,
      );
      expect(result).toMatchObject({
        ok: true,
        data: {
          closeWindows: [],
          blockWindows: [
            {
              windowId,
              designers: [{ id: kim, name: '김' }],
              menus: [{ menuName: '커트', designerId: kim }],
            },
          ],
          keptHolding: [{ id: held.id, windowId }],
        },
      });
    });
  });

  it('30분 단위가 아닌 시간은 받지 않는다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const result = await previewPartialCloseInDb(
        tx,
        ownerScope(shop.shopId),
        {
          ranges: [{ startAt: at('13:10').toISOString(), endAt: at('14:00').toISOString() }],
          designers: [],
        },
        now,
      );
      expect(result).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
    });
  });
});

describeDb('부분 마감 저장 (실제 DB)', () => {
  it('한 시술 매물은 다른 곳 예약으로 마감하고, 시간대는 고른 시간만 막거나 통째로 마감하고, 예약됨·결제 중은 그대로 둔다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const customer = await createTestCustomer(tx);
      const kim = await createTestDesigner(tx, shop.shopId, '김');
      const [open, reserved, held] = await tx
        .insert(slots)
        .values([
          testSlot(shop, '09:00', '10:00'),
          testSlot(shop, '10:00', '11:00', { status: 'reserved' }),
          testSlot(shop, '11:00', '12:00', {
            holdCustomerId: customer.customerId,
            holdExpiresAt: new Date(now.getTime() + 5 * 60 * 1000),
          }),
        ])
        .returning({ id: slots.id });
      const partly = await addWindow(tx, shop, {
        from: '12:00',
        to: '16:00',
        menus: [
          { name: '커트', designerName: '김' },
          { name: '펌', designerName: '이' },
        ],
      });
      const whole = await addWindow(tx, shop, {
        from: '17:00',
        to: '18:00',
        menus: [{ name: '커트', designerName: null }],
      });

      const result = await partialCloseInDb(
        tx,
        ownerScope(shop.shopId),
        shop.createdBy,
        {
          ranges: [
            { startAt: at('09:00').toISOString(), endAt: at('12:00').toISOString() },
            { startAt: at('13:00').toISOString(), endAt: at('14:00').toISOString() },
            { startAt: at('17:00').toISOString(), endAt: at('18:00').toISOString() },
          ],
          designers: [kim],
        },
        now,
      );
      expect(result).toMatchObject({
        ok: true,
        data: {
          closedSlots: 1,
          closedWindows: 1,
          blockedWindows: 1,
          // 화면이 확인 화면과 견주어 다르게 마감한 것을 알린다(SLOT-24)
          closed: {
            closeSlots: [{ id: open.id }],
            closeWindows: [{ id: whole }],
            blockWindows: [{ windowId: partly }],
          },
          keptReserved: [{ id: reserved.id }],
          keptHolding: [{ id: held.id }],
        },
      });

      const slotRows = await tx
        .select({ id: slots.id, status: slots.status, closeReason: slots.closeReason })
        .from(slots)
        .where(inArray(slots.id, [open.id, reserved.id, held.id]));
      const byId = new Map(slotRows.map((row) => [row.id, row]));
      expect(byId.get(open.id)).toMatchObject({ status: 'closed', closeReason: 'other_channel' });
      expect(byId.get(reserved.id)).toMatchObject({ status: 'reserved' });
      expect(byId.get(held.id)).toMatchObject({ status: 'published' });

      const windowRows = await tx
        .select({ id: slotWindows.id, status: slotWindows.status, reason: slotWindows.closeReason })
        .from(slotWindows)
        .where(inArray(slotWindows.id, [partly, whole]));
      expect(windowRows.find((row) => row.id === whole)).toMatchObject({
        status: 'closed',
        reason: 'other_channel',
      });
      expect(windowRows.find((row) => row.id === partly)).toMatchObject({ status: 'published' });

      const blocks = await tx
        .select({
          windowId: slotWindowBlocks.windowId,
          designerName: slotWindowBlocks.designerName,
          designerId: slotWindowBlocks.designerId,
          startAt: slotWindowBlocks.startAt,
          endAt: slotWindowBlocks.endAt,
          createdBy: slotWindowBlocks.createdBy,
        })
        .from(slotWindowBlocks)
        .where(inArray(slotWindowBlocks.windowId, [partly, whole]));
      expect(blocks).toEqual([
        {
          windowId: partly,
          designerName: '김',
          // 고른 디자이너와 그때 이름을 같이 남긴다(연결 33)
          designerId: kim,
          startAt: at('13:00'),
          endAt: at('14:00'),
          createdBy: shop.createdBy,
        },
      ]);
    });
  });

  it('전에 막아 둔 시간과 합쳐 시간대가 다 막히면 시간대를 마감하고, 이미 막힌 시간만 고르면 NOTHING_TO_CLOSE', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const windowId = await addWindow(tx, shop, {
        from: '12:00',
        to: '16:00',
        menus: [{ name: '커트', designerName: null }],
      });

      const first = await partialCloseInDb(
        tx,
        ownerScope(shop.shopId),
        shop.createdBy,
        chosen('12:00', '14:00'),
        now,
      );
      expect(first).toMatchObject({ ok: true, data: { blockedWindows: 1, closedWindows: 0 } });

      const again = await partialCloseInDb(
        tx,
        ownerScope(shop.shopId),
        shop.createdBy,
        chosen('12:30', '13:30'),
        now,
      );
      expect(again).toMatchObject({ ok: false, error: { code: 'NOTHING_TO_CLOSE' } });

      const rest = await partialCloseInDb(
        tx,
        ownerScope(shop.shopId),
        shop.createdBy,
        chosen('14:00', '16:00'),
        now,
      );
      expect(rest).toMatchObject({ ok: true, data: { closedWindows: 1, blockedWindows: 0 } });
      const [row] = await tx
        .select({ status: slotWindows.status, reason: slotWindows.closeReason })
        .from(slotWindows)
        .where(eq(slotWindows.id, windowId));
      expect(row).toEqual({ status: 'closed', reason: 'other_channel' });
    });
  });

  it('이름이 아니라 고른 디자이너로 마감한다: 이름이 같은 다른 디자이너의 매물은 그대로 둔다(DESIGNER-06)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      // 숨긴 디자이너와 같은 이름의 새 디자이너는 다른 사람이다
      const old = await createTestDesigner(tx, shop.shopId, '김', { hiddenAt: now });
      const kim = await createTestDesigner(tx, shop.shopId, '김');
      const [oldKims, kims] = await tx
        .insert(slots)
        .values([
          testSlot(shop, '13:00', '14:00', { designerName: '김', designerId: old }),
          testSlot(shop, '13:30', '14:30', { designerName: '김 실장', designerId: kim }),
        ])
        .returning({ id: slots.id });
      const result = await partialCloseInDb(
        tx,
        ownerScope(shop.shopId),
        shop.createdBy,
        chosen('13:00', '15:00', [kim]),
        now,
      );
      expect(result).toMatchObject({ ok: true, data: { closedSlots: 1 } });
      const rows = await tx
        .select({ id: slots.id, status: slots.status })
        .from(slots)
        .where(inArray(slots.id, [oldKims.id, kims.id]));
      expect(new Map(rows.map((row) => [row.id, row.status]))).toEqual(
        new Map([
          [oldKims.id, 'published'],
          [kims.id, 'closed'],
        ]),
      );
    });
  });

  it('다른 샵 디자이너나 없는 디자이너를 고르면 INVALID_INPUT이고 아무것도 마감하지 않는다(DESIGNER-11)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const other = await createTestShop(tx);
      const mine = await createTestDesigner(tx, shop.shopId, '김');
      const theirs = await createTestDesigner(tx, other.shopId, '김');
      const [slot] = await tx
        .insert(slots)
        .values(testSlot(shop, '13:00', '14:00'))
        .returning({ id: slots.id });
      for (const designers of [[theirs], [mine, theirs], [crypto.randomUUID()]]) {
        const input = chosen('13:00', '14:00', designers);
        const failed = { ok: false, error: { code: 'INVALID_INPUT' } };
        expect(
          await previewPartialCloseInDb(tx, ownerScope(shop.shopId), input, now),
        ).toMatchObject(failed);
        expect(
          await partialCloseInDb(tx, ownerScope(shop.shopId), shop.createdBy, input, now),
        ).toMatchObject(failed);
      }
      const [row] = await tx
        .select({ status: slots.status })
        .from(slots)
        .where(eq(slots.id, slot.id));
      expect(row.status).toBe('published');
    });
  });

  it('다른 샵의 매물·시간대는 건드리지 않는다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const other = await createTestShop(tx);
      const [othersSlot] = await tx
        .insert(slots)
        .values(testSlot(other, '13:00', '14:00'))
        .returning({ id: slots.id });
      const othersWindow = await addWindow(tx, other, {
        from: '12:00',
        to: '16:00',
        menus: [{ name: '커트', designerName: null }],
      });

      const result = await partialCloseInDb(
        tx,
        ownerScope(shop.shopId),
        shop.createdBy,
        chosen('12:00', '16:00'),
        now,
      );
      expect(result).toMatchObject({ ok: false, error: { code: 'NOTHING_TO_CLOSE' } });
      const [slotRow] = await tx
        .select({ status: slots.status })
        .from(slots)
        .where(eq(slots.id, othersSlot.id));
      expect(slotRow.status).toBe('published');
      const blocks = await tx
        .select({ id: slotWindowBlocks.id })
        .from(slotWindowBlocks)
        .where(eq(slotWindowBlocks.windowId, othersWindow));
      expect(blocks).toEqual([]);
    });
  });
});

describeDb('디자이너 계정의 부분 마감 (실제 DB, S-415)', () => {
  it('무엇을 골라 보내든 자기 매물과 서비스만 마감하고, 같이 든 시간대는 자기 서비스만 막는다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const jisu = await designerNamed(tx, shop.shopId, '지수');
      const minho = await designerNamed(tx, shop.shopId, '민호');
      const [own, others, unassigned] = await tx
        .insert(slots)
        .values([
          testSlot(shop, '10:00', '11:00', jisu),
          testSlot(shop, '11:00', '12:00', minho),
          testSlot(shop, '12:00', '13:00'),
        ])
        .returning({ id: slots.id });
      const shared = await addWindow(tx, shop, {
        from: '14:00',
        to: '16:00',
        menus: [
          { name: '커트', designerName: '지수' },
          { name: '민호 커트', designerName: '민호' },
        ],
      });
      const ownWindow = await addWindow(tx, shop, {
        from: '17:00',
        to: '19:00',
        menus: [{ name: '커트', designerName: '지수' }],
      });

      // 화면에 없는 값이지만 서버 함수는 직접 부를 수 있다: 민호를 골라 보내도 지수 것만 마감한다
      const result = await partialCloseInDb(
        tx,
        designerScope(shop.shopId, jisu.designerId!),
        shop.createdBy,
        chosen('10:00', '19:00', [minho.designerId!]),
        now,
      );
      expect(result).toMatchObject({
        ok: true,
        data: { closedSlots: 1, closedWindows: 1, blockedWindows: 1 },
      });

      const slotRows = await tx
        .select({ id: slots.id, status: slots.status })
        .from(slots)
        .where(inArray(slots.id, [own.id, others.id, unassigned.id]));
      expect(new Map(slotRows.map((row) => [row.id, row.status]))).toEqual(
        new Map([
          [own.id, 'closed'],
          [others.id, 'published'],
          [unassigned.id, 'published'],
        ]),
      );
      const windowRows = await tx
        .select({ id: slotWindows.id, status: slotWindows.status })
        .from(slotWindows)
        .where(inArray(slotWindows.id, [shared, ownWindow]));
      expect(new Map(windowRows.map((row) => [row.id, row.status]))).toEqual(
        new Map([
          [shared, 'published'],
          [ownWindow, 'closed'],
        ]),
      );
      const blocks = await tx
        .select({ designerId: slotWindowBlocks.designerId, startAt: slotWindowBlocks.startAt })
        .from(slotWindowBlocks)
        .where(eq(slotWindowBlocks.windowId, shared));
      expect(blocks).toEqual([{ designerId: jisu.designerId, startAt: at('14:00') }]);
    });
  });
});
