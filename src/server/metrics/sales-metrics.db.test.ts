// 핵심 지표 계산을 실제 DB(TEST_DATABASE_URL)로 확인한다 (A-106·S-504, #641·#651).
// 기댓값은 docs/stage3-spec.md A-106 '지표 정의'와 #641 3장(11/29 nnoinn 답)에서 손으로 셌다. 기간은 2026-11-01 하루(한국 시간)다

import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import {
  customers,
  menus,
  profiles,
  slots,
  slotWindowBlocks,
  slotWindowMenus,
  slotWindows,
} from '@/db/schema';
import { SLOT_CLOSE_REASONS } from '@/db/schema/slots';

import {
  createTestCustomer,
  createTestReservation,
  createTestShop,
  createTestUser,
  designerNamed,
  testSlot,
  type TestShop,
} from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../tests/db/test-db';
import { getSalesMetrics } from './sales-metrics';

const at = (hm: string, day = '2026-11-01') => new Date(`${day}T${hm}:00+09:00`);
/** 하루: [11/1 0시, 11/2 0시) */
const DAY = { from: at('00:00'), to: at('00:00', '2026-11-02') };
const oneShop = (tx: TestTx, shop: TestShop) =>
  getSalesMetrics(tx, { shopId: shop.shopId, ...DAY });

const closed = (closeReason: string, closedAt = at('07:00')) => ({
  status: 'closed',
  closeReason,
  closedAt,
  adminCloseCode: closeReason === 'admin' ? 'other' : null,
});

/** 시간대 하나와 디자이너마다 서비스 하나씩(이름이 null이면 '정하지 않음') */
async function createWindow(
  tx: TestTx,
  shop: TestShop,
  [start, end]: [string, string],
  designerNames: (string | null)[],
  extra: Partial<typeof slotWindows.$inferInsert> = {},
) {
  const [window] = await tx
    .insert(slotWindows)
    .values({
      shopId: shop.shopId,
      startAt: at(start),
      endAt: at(end),
      publishAt: at('10:00', '2026-10-30'),
      status: 'published',
      createdBy: shop.createdBy,
      ...extra,
    })
    .returning({ id: slotWindows.id });
  for (const [index, name] of designerNames.entries()) {
    const [menu] = await tx
      .insert(menus)
      .values({
        shopId: shop.shopId,
        serviceType: 'cut',
        name: `시간대 커트 ${index}`,
        listPrice: 20000,
        durationMinutes: 60,
        sortOrder: index + 1,
      })
      .returning({ id: menus.id });
    await tx.insert(slotWindowMenus).values({
      windowId: window.id,
      menuId: menu.id,
      serviceType: 'cut',
      menuName: '시간대 커트',
      ...(await designerNamed(tx, shop.shopId, name)),
      listPrice: 20000,
      durationMinutes: 60,
      discountRate: 30,
      salePrice: 14000,
    });
  }
  return window.id;
}

/** 같은 사람 표시(profiles.identity_hash)가 있는 새 로그인의 고객 */
async function customerWithIdentity(tx: TestTx, identityHash: string) {
  const userId = await createTestUser(tx);
  await tx.update(profiles).set({ identityHash }).where(eq(profiles.id, userId));
  const [row] = await tx
    .insert(customers)
    .values({ userId, name: '고객', nickname: '고객' })
    .returning({ id: customers.id });
  return row.id;
}

describeDb('핵심 지표 계산 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('아무것도 없으면 모두 0이고, 할인율별은 그래도 다섯 줄이다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const none = { posted: 0, sold: 0, excluded: 0 };
      expect(await oneShop(tx, shop)).toEqual({
        slots: none,
        byDiscountRate: [10, 20, 30, 40, 50].map((discountRate) => ({ discountRate, ...none })),
        windows: { openMinutes: 0, reservedMinutes: 0 },
        visits: { visited: 0, noShow: 0 },
        customers: { new: 0, returning: 0 },
      });
    });
  });

  it('예약이 확정된 매물은 나중에 취소·노쇼·무효가 돼도 판매로 세고, 안 팔린 매물은 게시로만 센다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const { customerId } = await createTestCustomer(tx);
      await tx.insert(slots).values(testSlot(shop, '08:00', '09:00'));
      await createTestReservation(tx, shop, customerId, '09:00', '10:00', 'confirmed');
      await createTestReservation(tx, shop, customerId, '10:00', '11:00', 'cancelled', {
        cancelActor: 'customer',
      });
      await createTestReservation(tx, shop, customerId, '11:00', '12:00', 'completed', {
        visitResult: 'no_show',
      });
      await createTestReservation(tx, shop, customerId, '12:00', '13:00', 'completed', {
        visitResult: 'visited',
        voidedAt: at('20:00'),
      });
      expect((await oneShop(tx, shop)).slots).toEqual({ posted: 5, sold: 4, excluded: 0 });
    });
  });

  it('팔릴 기회가 없던 마감은 사유마다 분모에서 뺄 수로 센다. 홀딩이 풀려 닫힌 칸(hold_released)은 넣지 않는다', async () => {
    await withRollback(async (tx) => {
      for (const reason of SLOT_CLOSE_REASONS) {
        const shop = await createTestShop(tx);
        await tx.insert(slots).values(testSlot(shop, '09:00', '10:00', closed(reason)));
        expect({ reason, ...(await oneShop(tx, shop)).slots }).toEqual({
          reason,
          posted: 1,
          sold: 0,
          excluded: reason === 'hold_released' ? 0 : 1,
        });
      }
    });
  });

  it('게시 시각 전에 마감한 매물은 게시로도 세지 않는다. 게시한 그 시각에 마감했으면 센다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const publishAt = at('10:00', '2026-10-30');
      await tx
        .insert(slots)
        .values([
          testSlot(shop, '09:00', '10:00', closed('mistake', at('09:59', '2026-10-30'))),
          testSlot(shop, '10:00', '11:00', closed('mistake', publishAt)),
        ]);
      expect((await oneShop(tx, shop)).slots).toEqual({ posted: 1, sold: 0, excluded: 1 });
    });
  });

  it('할인율별로 나눈 수를 더하면 전체와 같다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const { customerId } = await createTestCustomer(tx);
      await tx
        .insert(slots)
        .values([
          testSlot(shop, '08:00', '09:00', { discountRate: 10 }),
          testSlot(shop, '09:00', '10:00', { discountRate: 50 }),
          testSlot(shop, '10:00', '11:00', { discountRate: 50, ...closed('other_channel') }),
        ]);
      await createTestReservation(
        tx,
        shop,
        customerId,
        '11:00',
        '12:00',
        'confirmed',
        {},
        {
          discountRate: 50,
        },
      );
      const { slots: total, byDiscountRate } = await oneShop(tx, shop);
      expect(byDiscountRate).toEqual([
        { discountRate: 10, posted: 1, sold: 0, excluded: 0 },
        { discountRate: 20, posted: 0, sold: 0, excluded: 0 },
        { discountRate: 30, posted: 0, sold: 0, excluded: 0 },
        { discountRate: 40, posted: 0, sold: 0, excluded: 0 },
        { discountRate: 50, posted: 3, sold: 1, excluded: 1 },
      ]);
      expect(total).toEqual({ posted: 4, sold: 1, excluded: 1 });
    });
  });

  it('서비스 시작 시각이 기간의 시작이면 넣고 끝이면 뺀다. 매물·시간대·방문이 모두 같다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const { customerId } = await createTestCustomer(tx);
      const visited = { visitResult: 'visited' } as const;
      await createTestReservation(tx, shop, customerId, '00:00', '01:00', 'completed', visited);
      await createTestReservation(tx, shop, customerId, '01:00', '02:00', 'completed', visited, {
        startAt: at('00:00', '2026-11-02'),
        endAt: at('01:00', '2026-11-02'),
      });
      await createTestReservation(tx, shop, customerId, '02:00', '03:00', 'completed', visited, {
        startAt: at('23:30', '2026-10-31'),
        endAt: at('00:30'),
      });
      await createWindow(tx, shop, ['00:00', '02:00'], ['가은']);
      await createWindow(tx, shop, ['00:00', '02:00'], ['가은'], {
        startAt: at('00:00', '2026-11-02'),
        endAt: at('02:00', '2026-11-02'),
      });
      const metrics = await oneShop(tx, shop);
      expect(metrics.slots.posted).toBe(1);
      expect(metrics.visits).toEqual({ visited: 1, noShow: 0 });
      // 0:00~2:00에서 정하지 않음 예약(전날 23:30~0:30, 0:00~1:00)이 막은 0:00~1:00을 뺀다
      expect(metrics.windows).toEqual({ openMinutes: 60, reservedMinutes: 0 });
    });
  });

  it('시간대에서 생긴 칸은 한 시술 매물에 넣지 않고 예약된 시간으로 센다. 취소된 예약도 판매한 시간이다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const { customerId } = await createTestCustomer(tx);
      const windowId = await createWindow(tx, shop, ['13:00', '18:00'], ['가은', '나래']);
      const gaeun = { windowId, ...(await designerNamed(tx, shop.shopId, '가은')) };
      const narae = { windowId, ...(await designerNamed(tx, shop.shopId, '나래')) };
      await createTestReservation(tx, shop, customerId, '13:00', '14:00', 'confirmed', {}, gaeun);
      await createTestReservation(tx, shop, customerId, '13:00', '14:30', 'confirmed', {}, narae);
      await createTestReservation(
        tx,
        shop,
        customerId,
        '15:00',
        '16:00',
        'cancelled',
        { cancelActor: 'customer' },
        gaeun,
      );
      // 결제 없이 끝난 칸은 예약이 없다
      await tx
        .insert(slots)
        .values(testSlot(shop, '17:00', '18:00', { ...gaeun, ...closed('hold_released') }));
      const metrics = await oneShop(tx, shop);
      expect(metrics.slots).toEqual({ posted: 0, sold: 0, excluded: 0 });
      expect(metrics.windows).toEqual({ openMinutes: 600, reservedMinutes: 210 });
    });
  });

  it('부분 마감과 같은 묶음의 다른 매물 예약은 그 디자이너 몫만큼 열어 둔 시간에서 뺀다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const { customerId } = await createTestCustomer(tx);
      const windowId = await createWindow(tx, shop, ['13:00', '18:00'], ['가은', '나래']);
      const gaeun = await designerNamed(tx, shop.shopId, '가은');
      const narae = await designerNamed(tx, shop.shopId, '나래');
      await tx.insert(slotWindowBlocks).values({
        windowId,
        ...gaeun,
        startAt: at('13:00'),
        endAt: at('14:00'),
        createdBy: shop.createdBy,
      });
      // 나래의 한 시술 매물이 시간대와 30분 겹쳐 예약됐다(17:30~18:30)
      await createTestReservation(tx, shop, customerId, '17:30', '18:30', 'confirmed', {}, narae);
      // 시간대 바로 뒤의 예약은 겹치지 않는다
      await createTestReservation(tx, shop, customerId, '18:00', '19:00', 'confirmed', {}, gaeun);
      expect((await oneShop(tx, shop)).windows).toEqual({ openMinutes: 510, reservedMinutes: 0 });
    });
  });

  it('다른 매물의 예약이 취소되면 그 시간은 다시 열려서 빼지 않는다. 원장님 사정 취소는 [다시 열기] 전까지 뺀다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const { customerId } = await createTestCustomer(tx);
      await createWindow(tx, shop, ['13:00', '18:00'], ['가은']);
      const gaeun = await designerNamed(tx, shop.shopId, '가은');
      const cancelled = (hm: [string, string], reservation: object) =>
        createTestReservation(tx, shop, customerId, ...hm, 'cancelled', reservation, gaeun);
      await cancelled(['13:00', '14:00'], { cancelActor: 'customer' });
      await cancelled(['14:00', '15:00'], {
        cancelActor: 'owner_fault',
        sameTimeReopenedAt: at('08:00'),
      });
      expect((await oneShop(tx, shop)).windows.openMinutes).toBe(300);
      await cancelled(['15:00', '16:00'], { cancelActor: 'owner_fault' });
      expect((await oneShop(tx, shop)).windows.openMinutes).toBe(240);
    });
  });

  it('시간대를 도중에 마감하면 마감한 뒤만 빼고, 게시 전에 마감한 시간대는 세지 않는다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      await createWindow(tx, shop, ['09:00', '12:00'], ['가은'], closed('other', at('10:00')));
      await createWindow(
        tx,
        shop,
        ['13:00', '18:00'],
        ['가은'],
        closed('mistake', at('09:00', '2026-10-30')),
      );
      expect((await oneShop(tx, shop)).windows).toEqual({ openMinutes: 60, reservedMinutes: 0 });
    });
  });

  it('노쇼율은 방문·노쇼로 처리한 예약만 센다. 처리 전 예약, 취소, 무효는 뺀다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const { customerId } = await createTestCustomer(tx);
      const reserve = (
        hm: [string, string],
        status: 'confirmed' | 'completed' | 'cancelled',
        extra: object = {},
      ) => createTestReservation(tx, shop, customerId, ...hm, status, extra);
      await reserve(['08:00', '09:00'], 'completed', { visitResult: 'visited' });
      await reserve(['09:00', '10:00'], 'completed', { visitResult: 'visited' });
      await reserve(['10:00', '11:00'], 'completed', { visitResult: 'no_show' });
      await reserve(['11:00', '12:00'], 'confirmed');
      await reserve(['12:00', '13:00'], 'cancelled', { cancelActor: 'agreed' });
      await reserve(['13:00', '14:00'], 'completed', {
        visitResult: 'no_show',
        voidedAt: at('20:00'),
      });
      expect((await oneShop(tx, shop)).visits).toEqual({ visited: 2, noShow: 1 });
    });
  });

  it('신규·재방문은 사람마다 한 번 세고, 기간 전에 그 샵에 온 적이 있으면 재방문이다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const other = await createTestShop(tx);
      const newcomer = await createTestCustomer(tx);
      const regular = await createTestCustomer(tx);
      const cancelledBefore = await createTestCustomer(tx);
      const onlyCancelled = await createTestCustomer(tx);
      const before = { startAt: at('10:00', '2026-10-20'), endAt: at('11:00', '2026-10-20') };
      const later = { startAt: at('10:00', '2026-11-05'), endAt: at('11:00', '2026-11-05') };
      const visited = { visitResult: 'visited' } as const;
      const cancelled = { cancelActor: 'customer' } as const;

      // 하루에 두 번 온 신규(예약한 순서로 남긴 표시는 보지 않는다). 다른 샵 이력과 기간 뒤 예약은 상관없다
      const first = { ...visited, newCustomer: false };
      await createTestReservation(
        tx,
        shop,
        newcomer.customerId,
        '08:00',
        '09:00',
        'completed',
        first,
      );
      await createTestReservation(tx, shop, newcomer.customerId, '09:00', '10:00', 'confirmed');
      await createTestReservation(
        tx,
        other,
        newcomer.customerId,
        '08:00',
        '09:00',
        'completed',
        visited,
        before,
      );
      await createTestReservation(
        tx,
        shop,
        newcomer.customerId,
        '08:00',
        '09:00',
        'confirmed',
        {},
        later,
      );
      // 기간 전에 노쇼로 끝난 이력도 이력이다
      await createTestReservation(
        tx,
        shop,
        regular.customerId,
        '08:00',
        '09:00',
        'completed',
        { visitResult: 'no_show' },
        before,
      );
      await createTestReservation(tx, shop, regular.customerId, '10:00', '11:00', 'confirmed');
      // 취소된 예약은 이력이 아니다
      await createTestReservation(
        tx,
        shop,
        cancelledBefore.customerId,
        '08:00',
        '09:00',
        'cancelled',
        cancelled,
        before,
      );
      await createTestReservation(
        tx,
        shop,
        cancelledBefore.customerId,
        '11:00',
        '12:00',
        'confirmed',
      );
      // 기간 안에 취소만 있으면 온 사람이 아니다
      await createTestReservation(
        tx,
        shop,
        onlyCancelled.customerId,
        '12:00',
        '13:00',
        'cancelled',
        cancelled,
      );
      expect((await oneShop(tx, shop)).customers).toEqual({ new: 2, returning: 1 });
    });
  });

  it('탈퇴하고 다시 가입한 같은 사람은 한 사람으로 본다(같은 로그인, 같은 사람 표시)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const before = { startAt: at('10:00', '2026-10-20'), endAt: at('11:00', '2026-10-20') };
      // 같은 로그인으로 다시 만든 고객 계정
      const old = await createTestCustomer(tx);
      await tx
        .update(customers)
        .set({ withdrawnAt: at('10:00', '2026-10-21') })
        .where(eq(customers.id, old.customerId));
      const [again] = await tx
        .insert(customers)
        .values({ userId: old.userId, name: '고객', nickname: '고객' })
        .returning({ id: customers.id });
      await createTestReservation(
        tx,
        shop,
        old.customerId,
        '08:00',
        '09:00',
        'completed',
        { visitResult: 'visited' },
        before,
      );
      await createTestReservation(tx, shop, again.id, '08:00', '09:00', 'confirmed');
      // 로그인 정보까지 지운 뒤 같은 이메일로 다시 가입한 사람(기간 안에 두 계정으로 왔다)
      const hash = `test-${crypto.randomUUID()}`;
      const gone = await customerWithIdentity(tx, hash);
      const back = await customerWithIdentity(tx, hash);
      await createTestReservation(tx, shop, gone, '09:00', '10:00', 'completed', {
        visitResult: 'visited',
      });
      await createTestReservation(tx, shop, back, '10:00', '11:00', 'confirmed');
      expect((await oneShop(tx, shop)).customers).toEqual({ new: 1, returning: 1 });
    });
  });

  it('샵을 고르면 그 샵만, 고르지 않으면 모든 샵을 더한다. 같은 손님도 샵마다 센다', async () => {
    await withRollback(async (tx) => {
      // 모든 샵을 세므로, 동시에 도는 테스트가 진짜로 저장한 매물(2026-11-01)과 겹치지 않는 먼 날을 쓴다
      const day = '2035-03-10';
      const period = { from: at('00:00', day), to: at('00:00', '2035-03-11') };
      const on = (start: string, end: string) => ({
        startAt: at(start, day),
        endAt: at(end, day),
        publishAt: at('10:00', '2035-03-08'),
      });
      const [a, b] = [await createTestShop(tx), await createTestShop(tx)];
      const { customerId } = await createTestCustomer(tx);
      await createTestReservation(
        tx,
        a,
        customerId,
        '08:00',
        '09:00',
        'completed',
        { visitResult: 'visited' },
        on('08:00', '09:00'),
      );
      await createTestReservation(
        tx,
        b,
        customerId,
        '09:00',
        '10:00',
        'completed',
        { visitResult: 'no_show' },
        on('09:00', '10:00'),
      );
      // 다른 샵의 예약은 이 샵 시간대의 시간을 빼지 않는다
      await createWindow(tx, a, ['09:00', '11:00'], ['가은'], on('09:00', '11:00'));
      await createWindow(tx, b, ['12:00', '13:00'], ['가은'], on('12:00', '13:00'));

      expect(await getSalesMetrics(tx, { shopId: a.shopId, ...period })).toMatchObject({
        slots: { posted: 1, sold: 1, excluded: 0 },
        windows: { openMinutes: 120, reservedMinutes: 0 },
        visits: { visited: 1, noShow: 0 },
        customers: { new: 1, returning: 0 },
      });
      expect(await getSalesMetrics(tx, period)).toMatchObject({
        slots: { posted: 2, sold: 2, excluded: 0 },
        windows: { openMinutes: 180, reservedMinutes: 0 },
        visits: { visited: 1, noShow: 1 },
        customers: { new: 2, returning: 0 },
      });
    });
  });
});
