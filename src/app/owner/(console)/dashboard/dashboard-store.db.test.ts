// 원장님 대시보드 조회가 그 샵의 오늘 이후 매물과 "처리 필요" 예약만 고르는지 실제 DB로 본다(O9, S-401, #21 Q12).
// "처리 필요" 예약은 방문 완료 창에서 하지 않은 옵션을 고르게 손님이 고른 옵션(S-111 ②)을 같이 읽는지도 본다.
// TEST_DATABASE_URL이 있을 때만 돈다(PR 자동 검사). docs/tech-guide.md 3-4 "DB 테스트"

import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { menus, orders, slots, slotWindowBlocks, slotWindowMenus, slotWindows } from '@/db/schema';

import {
  createTestCustomer,
  createTestReservation,
  createTestShop,
  designerNamed,
  designerScope,
  ownerScope,
  type TestShop,
  testSlot,
} from '../../../../../tests/db/fixtures';
import {
  closeTestDb,
  describeDb,
  type TestTx,
  withRollback,
} from '../../../../../tests/db/test-db';
import {
  selectDashboardSlots,
  selectDashboardWindows,
  selectNeedsVisitRecord,
} from './dashboard-store';

afterAll(closeTestDb);

// 매물 날짜는 2026-11-01(testSlot). 그날 0시부터 본다
const from = new Date('2026-11-01T00:00:00+09:00');

/** 'YYYY-MM-DD HH:MM'(한국 시간) */
const kst = (value: string) => new Date(`${value.replace(' ', 'T')}:00+09:00`);

/** 시간대 한 줄과 그 샵 메뉴(커트 20,000원 60분) 서비스 하나를 바로 넣는다(#308) */
async function addWindow(
  tx: TestTx,
  shop: TestShop,
  start: string,
  end: string,
  extra: Partial<typeof slotWindows.$inferInsert> = {},
  discountRate = 30,
) {
  const [row] = await tx
    .insert(slotWindows)
    .values({
      shopId: shop.shopId,
      startAt: kst(start),
      endAt: kst(end),
      publishAt: kst('2026-10-31 08:00'),
      status: 'published',
      createdBy: shop.createdBy,
      ...extra,
    })
    .returning({ id: slotWindows.id });
  await tx.insert(slotWindowMenus).values({
    windowId: row.id,
    menuId: shop.menuId,
    serviceType: 'cut',
    menuName: '커트',
    listPrice: 20000,
    durationMinutes: 60,
    discountRate,
    salePrice: 20000 * (1 - discountRate / 100),
  });
  return row.id;
}

describeDb('원장님 대시보드 조회 (실제 DB)', () => {
  it('그 샵의 from 이후 매물을 시작 순서로, 예약된 매물은 예약 id·예약번호와 같이', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const other = await createTestShop(tx);
      const customer = await createTestCustomer(tx);
      await tx.insert(slots).values([
        testSlot(shop, '15:00', '16:00'),
        testSlot(shop, '09:00', '10:00', { status: 'closed', closeReason: 'mistake' }),
        // 전날 매물: 빠진다
        testSlot(shop, '10:00', '11:00', {
          startAt: new Date('2026-10-31T10:00:00+09:00'),
          endAt: new Date('2026-10-31T11:00:00+09:00'),
        }),
        testSlot(other, '12:00', '13:00'),
      ]);
      const { reservation } = await createTestReservation(
        tx,
        shop,
        customer.customerId,
        '11:00',
        '12:00',
        'confirmed',
      );

      const rows = await selectDashboardSlots(tx, ownerScope(shop.shopId), from);
      expect(
        rows.map((row) => [row.startAt, row.status, row.reservationId, row.reservationCode]),
      ).toEqual([
        [new Date('2026-11-01T09:00:00+09:00').toISOString(), 'closed', null, null],
        [
          new Date('2026-11-01T11:00:00+09:00').toISOString(),
          'reserved',
          reservation.id,
          reservation.code,
        ],
        [new Date('2026-11-01T15:00:00+09:00').toISOString(), 'published', null, null],
      ]);
    });
  });

  it('결제 없이 홀딩이 끝나 마감된 매물(hold_released)은 빼고, 다른 사유로 마감한 매물은 남긴다(#308 ④)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      await tx
        .insert(slots)
        .values([
          testSlot(shop, '09:00', '10:00', { status: 'closed', closeReason: 'hold_released' }),
          testSlot(shop, '10:00', '11:00', { status: 'closed', closeReason: 'other_channel' }),
          testSlot(shop, '11:00', '12:00'),
        ]);

      const rows = await selectDashboardSlots(tx, ownerScope(shop.shopId), from);
      expect(rows.map((row) => [row.startAt, row.status, row.closeReason])).toEqual([
        [new Date('2026-11-01T10:00:00+09:00').toISOString(), 'closed', 'other_channel'],
        [new Date('2026-11-01T11:00:00+09:00').toISOString(), 'published', null],
      ]);
    });
  });

  it('시간대 안에서 손님이 결제 중인 칸은 빼고 결제가 끝난 칸은 보인다. 원장님이 올린 매물은 결제 중이어도 보인다(WINDOW-08)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const customer = await createTestCustomer(tx);
      const windowId = await addWindow(tx, shop, '2026-11-01 13:00', '2026-11-01 18:00');
      const hold = {
        holdCustomerId: customer.customerId,
        holdExpiresAt: kst('2026-11-01 09:10'),
      };
      await tx.insert(slots).values([
        // 원장님이 올린 매물: 손님이 결제 중이어도 보인다("다른 고객이 결제 중" 배지)
        testSlot(shop, '09:00', '10:00', hold),
        // 시간대 안: 결제 중인 칸은 빠지고, 결제가 끝난 칸(예약됨)은 보인다
        testSlot(shop, '13:00', '14:00', { windowId, ...hold }),
        testSlot(shop, '15:00', '16:00', { windowId, status: 'reserved' }),
      ]);

      const rows = await selectDashboardSlots(tx, ownerScope(shop.shopId), from);
      expect(rows.map((row) => [row.startAt, row.status, row.windowId])).toEqual([
        [kst('2026-11-01 09:00').toISOString(), 'published', null],
        [kst('2026-11-01 15:00').toISOString(), 'reserved', windowId],
      ]);
    });
  });

  it('재등록한 취소 매물은 새 매물 id를 같이 주고, 줄은 한 번씩만 나온다(O13)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const [cancelled, notRelisted] = await tx
        .insert(slots)
        .values([
          testSlot(shop, '13:00', '14:00', { status: 'cancelled' }),
          testSlot(shop, '16:00', '17:00', { status: 'cancelled' }),
        ])
        .returning({ id: slots.id });
      const [relisted] = await tx
        .insert(slots)
        .values(testSlot(shop, '13:00', '14:00', { relistedFromSlotId: cancelled.id }))
        .returning({ id: slots.id });

      const rows = await selectDashboardSlots(tx, ownerScope(shop.shopId), from);
      expect(rows.map((row) => [row.id, row.status, row.relistedSlotId])).toEqual(
        expect.arrayContaining([
          [cancelled.id, 'cancelled', relisted.id],
          [relisted.id, 'published', null],
          [notRelisted.id, 'cancelled', null],
        ]),
      );
      expect(rows).toHaveLength(3);
    });
  });

  it('시간대 매물: 그 샵의 from 이후 시간대를 시작 순서로 서비스·할인율과 함께, 마감한 시간대는 사유와 같이(#308)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const other = await createTestShop(tx);
      await addWindow(tx, shop, '2026-11-01 13:00', '2026-11-01 15:00');
      await addWindow(
        tx,
        shop,
        '2026-11-01 10:00',
        '2026-11-01 12:00',
        {
          status: 'closed',
          closedAt: kst('2026-10-31 20:00'),
          closeReason: 'mistake',
        },
        20,
      );
      // 전날 시간대, 다른 샵 시간대는 빠진다
      await addWindow(tx, shop, '2026-10-31 13:00', '2026-10-31 15:00');
      await addWindow(tx, other, '2026-11-01 13:00', '2026-11-01 15:00');

      const rows = await selectDashboardWindows(
        tx,
        ownerScope(shop.shopId),
        from,
        kst('2026-11-01 09:00'),
      );
      expect(
        rows.map((row) => [row.kind, row.startAt, row.state, row.closeReason, row.menus]),
      ).toEqual([
        [
          'window',
          kst('2026-11-01 10:00').toISOString(),
          'closed',
          'mistake',
          [{ menuId: shop.menuId, name: '커트', listPrice: 20000, discountRate: 20 }],
        ],
        [
          'window',
          kst('2026-11-01 13:00').toISOString(),
          'published',
          null,
          [{ menuId: shop.menuId, name: '커트', listPrice: 20000, discountRate: 30 }],
        ],
      ]);
    });
  });

  it('밤 12시를 넘겨 이어지는 시간대: ongoing이면 어제 시작했어도 끝날 때까지 읽고, 끝나면 뺀다(WINDOW-11)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const other = await createTestShop(tx);
      const open = await addWindow(tx, shop, '2026-10-31 22:00', '2026-11-01 02:00');
      // 밤 12시 뒤에 마감해도 끝날 때까지 남는다(남긴 칸 안내가 이 줄에 나온다, WINDOW-06)
      const closed = await addWindow(tx, shop, '2026-10-31 23:00', '2026-11-01 01:30', {
        status: 'closed',
        closedAt: kst('2026-11-01 00:10'),
        closeReason: 'mistake',
      });
      const today = await addWindow(tx, shop, '2026-11-01 13:00', '2026-11-01 15:00');
      // 어제 끝난 시간대, 다른 샵의 이어지는 시간대는 빠진다
      await addWindow(tx, shop, '2026-10-31 13:00', '2026-10-31 15:00');
      await addWindow(tx, other, '2026-10-31 22:00', '2026-11-01 02:00');
      const read = async (now: string, options?: { ongoing: boolean }) =>
        (await selectDashboardWindows(tx, ownerScope(shop.shopId), from, kst(now), options)).map(
          (row) => [row.id, row.state],
        );

      expect(await read('2026-11-01 00:20', { ongoing: true })).toEqual([
        [open, 'published'],
        [closed, 'closed'],
        [today, 'published'],
      ]);
      // 딱 끝나는 시각부터는 빠진다
      expect(await read('2026-11-01 02:00', { ongoing: true })).toEqual([[today, 'published']]);
      // 예약 현황 캘린더는 시작한 날로만 읽는다
      expect(await read('2026-11-01 00:20')).toEqual([[today, 'published']]);
    });
  });

  it('밤 12시를 넘겨 이어지는 시간대도 밤 12시 뒤의 예약을 빼고 상태를 계산한다(WINDOW-11)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const customer = await createTestCustomer(tx);
      const open = await addWindow(tx, shop, '2026-10-31 22:00', '2026-11-01 02:00');
      // 남은 00:30~02:00 가운데 00:30~01:30이 예약되면 60분 서비스가 들어갈 시간이 없다
      await createTestReservation(tx, shop, customer.customerId, '00:30', '01:30', 'confirmed');

      const rows = await selectDashboardWindows(
        tx,
        ownerScope(shop.shopId),
        from,
        kst('2026-11-01 00:05'),
        { ongoing: true },
      );
      expect(rows.map((row) => [row.id, row.state])).toEqual([[open, 'full']]);
    });
  });

  it('운영자 마감이면 원장님에게 보여 줄 사유 코드를 같이 주고, 원장님이 마감했으면 null(#489, #499)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      await tx.insert(slots).values([
        testSlot(shop, '09:00', '10:00', {
          status: 'closed',
          closeReason: 'admin',
          adminCloseCode: 'listing_mismatch',
        }),
        testSlot(shop, '10:00', '11:00', { status: 'closed', closeReason: 'mistake' }),
        testSlot(shop, '11:00', '12:00'),
      ]);
      await addWindow(tx, shop, '2026-11-01 13:00', '2026-11-01 15:00', {
        status: 'closed',
        closeReason: 'admin',
        adminCloseCode: 'user_inquiry',
      });
      await addWindow(tx, shop, '2026-11-01 16:00', '2026-11-01 18:00', {
        status: 'closed',
        closeReason: 'mistake',
      });

      const slotRows = await selectDashboardSlots(tx, ownerScope(shop.shopId), from);
      expect(slotRows.map((row) => [row.closeReason, row.adminCloseCode])).toEqual([
        ['admin', 'listing_mismatch'],
        ['mistake', null],
        [null, null],
      ]);
      const windowRows = await selectDashboardWindows(tx, ownerScope(shop.shopId), from, from);
      expect(windowRows.map((row) => [row.closeReason, row.adminCloseCode])).toEqual([
        ['admin', 'user_inquiry'],
        ['mistake', null],
      ]);
    });
  });

  it('매물·시간대의 등록 시각을 같이 읽는다(등록 최신 순 정렬, #358 5번)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      await tx
        .insert(slots)
        .values(testSlot(shop, '09:00', '10:00', { createdAt: kst('2026-10-29 21:30') }));
      await addWindow(tx, shop, '2026-11-01 13:00', '2026-11-01 18:00', {
        createdAt: kst('2026-10-30 08:15'),
      });

      const [slotRows, windowRows] = await Promise.all([
        selectDashboardSlots(tx, ownerScope(shop.shopId), from),
        selectDashboardWindows(tx, ownerScope(shop.shopId), from, kst('2026-11-01 08:00')),
      ]);
      expect(slotRows.map((row) => row.createdAt)).toEqual([kst('2026-10-29 21:30').toISOString()]);
      expect(windowRows.map((row) => row.createdAt)).toEqual([
        kst('2026-10-30 08:15').toISOString(),
      ]);
    });
  });

  it('시간대 상태: 게시 전이면 게시예정, 남은 시간에 들어가는 서비스가 없으면 full(#308)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      // 10:30 지금, 10:00~11:00에 60분 서비스: 10:00은 지났고 10:30에 시작하면 11:30에 끝나서 넘친다
      await addWindow(tx, shop, '2026-11-01 10:00', '2026-11-01 11:00');
      await addWindow(tx, shop, '2026-11-03 10:00', '2026-11-03 12:00', {
        status: 'scheduled',
        // 게시 시각(12:00)이 지금(10:30)보다 늦다
        publishAt: kst('2026-11-01 12:00'),
      });

      const rows = await selectDashboardWindows(
        tx,
        ownerScope(shop.shopId),
        from,
        kst('2026-11-01 10:30'),
      );
      expect(rows.map((row) => row.state)).toEqual(['full', 'scheduled']);
    });
  });

  it('시간대 상태: 부분 마감(S-210)으로 막은 시간도 차 있는 시간으로 본다(다 막히면 full, 일부면 게시중)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const blocked = await addWindow(tx, shop, '2026-11-01 13:00', '2026-11-01 15:00');
      const partly = await addWindow(tx, shop, '2026-11-01 16:00', '2026-11-01 18:00');
      const block = (windowId: string, start: string, end: string) => ({
        windowId,
        designerName: null,
        startAt: kst(start),
        endAt: kst(end),
        createdBy: shop.createdBy,
      });
      await tx
        .insert(slotWindowBlocks)
        .values([
          block(blocked, '2026-11-01 13:00', '2026-11-01 15:00'),
          block(partly, '2026-11-01 16:00', '2026-11-01 17:00'),
        ]);

      const rows = await selectDashboardWindows(
        tx,
        ownerScope(shop.shopId),
        from,
        kst('2026-11-01 10:30'),
      );
      expect(rows.map((row) => [row.id, row.state])).toEqual([
        [blocked, 'full'],
        [partly, 'published'],
      ]);
    });
  });

  it('마감한 시간대에는 손님이 결제 중이라 남긴 칸을 시작 순서로 같이 준다. 열린 시간대의 결제 중인 칸, 닫힌 칸, 예약된 칸은 넣지 않는다(WINDOW-06)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const customer = await createTestCustomer(tx);
      const closedId = await addWindow(tx, shop, '2026-11-01 10:00', '2026-11-01 15:00', {
        status: 'closed',
        closedAt: kst('2026-11-01 09:00'),
        closeReason: 'mistake',
      });
      const openId = await addWindow(tx, shop, '2026-11-01 16:00', '2026-11-01 18:00');
      const hold = {
        holdCustomerId: customer.customerId,
        holdExpiresAt: kst('2026-11-01 09:10'),
      };
      await tx.insert(slots).values([
        // 마감한 시간대: 결제 중인 두 칸은 남긴 칸(시작 순으로 나와야 해서 늦은 칸을 먼저 넣는다)
        testSlot(shop, '13:00', '14:00', { windowId: closedId, ...hold, menuName: '펌' }),
        testSlot(shop, '10:00', '11:00', { windowId: closedId, ...hold }),
        // 결제 없이 닫힌 칸과 예약된 칸은 남긴 칸이 아니다
        testSlot(shop, '11:00', '12:00', {
          windowId: closedId,
          status: 'closed',
          closedAt: kst('2026-11-01 09:00'),
          closeReason: 'hold_released',
        }),
        testSlot(shop, '12:00', '13:00', { windowId: closedId, status: 'reserved' }),
        // 열린 시간대에서 손님이 결제 중인 칸은 마감 때 남긴 칸이 아니다
        testSlot(shop, '16:00', '17:00', { windowId: openId, ...hold }),
      ]);

      const rows = await selectDashboardWindows(
        tx,
        ownerScope(shop.shopId),
        from,
        kst('2026-11-01 09:05'),
      );
      expect(rows.map((row) => [row.id, row.keptSlots])).toEqual([
        [
          closedId,
          [
            {
              startAt: kst('2026-11-01 10:00').toISOString(),
              endAt: kst('2026-11-01 11:00').toISOString(),
              menuName: '커트',
            },
            {
              startAt: kst('2026-11-01 13:00').toISOString(),
              endAt: kst('2026-11-01 14:00').toISOString(),
              menuName: '펌',
            },
          ],
        ],
        [openId, []],
      ]);
    });
  });

  it('처리 필요: 시작이 지났고 방문·노쇼 기록이 없는 예정 예약만', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const other = await createTestShop(tx);
      const customer = await createTestCustomer(tx);
      const need = await createTestReservation(
        tx,
        shop,
        customer.customerId,
        '09:00',
        '10:00',
        'confirmed',
      );
      // 방문 완료 기록이 있으면 빠진다
      await createTestReservation(tx, shop, customer.customerId, '10:00', '11:00', 'confirmed', {
        visitResult: 'visited',
        visitRecordedAt: new Date('2026-11-01T11:00:00+09:00'),
      });
      // 취소된 예약, 아직 시작 전 예약, 다른 샵 예약도 빠진다
      await createTestReservation(tx, shop, customer.customerId, '11:00', '12:00', 'cancelled');
      await createTestReservation(tx, shop, customer.customerId, '15:00', '16:00', 'confirmed');
      await createTestReservation(tx, other, customer.customerId, '09:00', '10:00', 'confirmed');

      const now = new Date('2026-11-01T13:00:00+09:00');
      const rows = await selectNeedsVisitRecord(tx, ownerScope(shop.shopId), now);
      expect(rows.map((row) => row.reservationCode)).toEqual([need.reservation.code]);
      // 옵션을 고르지 않은 예약은 빈 목록
      expect(rows[0].chosenOptions).toEqual([]);
    });
  });

  it('처리 필요: 손님이 고른 옵션을 주문에 복사된 순서로 같이 주고, 묶음 이름은 뺀다(S-111 ②)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const customer = await createTestCustomer(tx);
      const need = await createTestReservation(
        tx,
        shop,
        customer.customerId,
        '09:00',
        '10:00',
        'confirmed',
      );
      await tx
        .update(orders)
        .set({
          extraOptions: [
            { id: 'long', name: '어깨 아래 기장', amount: 5000, group: '기장' },
            { id: 'clinic', name: '클리닉', amount: 10000 },
          ],
          optionsAmount: 15000,
        })
        .where(eq(orders.id, need.order.id));

      const rows = await selectNeedsVisitRecord(
        tx,
        ownerScope(shop.shopId),
        new Date('2026-11-01T13:00:00+09:00'),
      );
      expect(rows.map((row) => row.chosenOptions)).toEqual([
        [
          { id: 'long', name: '어깨 아래 기장', amount: 5000 },
          { id: 'clinic', name: '클리닉', amount: 10000 },
        ],
      ]);
    });
  });

  it('디자이너는 자기 디자이너의 매물·처리 필요 예약만 본다. 다른 디자이너와 정하지 않음은 빠지고, 매니저는 모두 본다(S-415, MEMBER-07)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const customer = await createTestCustomer(tx);
      const minji = await designerNamed(tx, shop.shopId, '민지');
      const seoyeon = await designerNamed(tx, shop.shopId, '서연');
      await tx
        .insert(slots)
        .values([
          testSlot(shop, '14:00', '15:00', minji),
          testSlot(shop, '15:00', '16:00', seoyeon),
          testSlot(shop, '16:00', '17:00'),
        ]);
      const book = (start: string, end: string, designer: typeof minji | object) =>
        createTestReservation(tx, shop, customer.customerId, start, end, 'confirmed', {}, designer);
      const mine = await book('09:00', '10:00', minji);
      const hers = await book('10:00', '11:00', seoyeon);
      const nobodys = await book('11:00', '12:00', {});
      const now = kst('2026-11-01 13:00');

      const me = designerScope(shop.shopId, minji.designerId!);
      const startsOf = (rows: { startAt: string }[]) => rows.map((row) => row.startAt);
      expect(startsOf(await selectDashboardSlots(tx, me, from))).toEqual([
        kst('2026-11-01 09:00').toISOString(),
        kst('2026-11-01 14:00').toISOString(),
      ]);
      const codesOf = async (scope: Parameters<typeof selectNeedsVisitRecord>[1]) =>
        (await selectNeedsVisitRecord(tx, scope, now)).map((row) => row.reservationCode);
      expect(await codesOf(me)).toEqual([mine.reservation.code]);

      const manager = { ...me, role: 'manager' } as const;
      expect(await selectDashboardSlots(tx, manager, from)).toHaveLength(6);
      expect(await codesOf(manager)).toEqual([
        mine.reservation.code,
        hers.reservation.code,
        nobodys.reservation.code,
      ]);
    });
  });

  it('디자이너는 자기 서비스가 든 시간대만, 자기 서비스와 그 상태로만 본다(S-415, MEMBER-07)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const minji = await designerNamed(tx, shop.shopId, '민지');
      const seoyeon = await designerNamed(tx, shop.shopId, '서연');
      const [perm] = await tx
        .insert(menus)
        .values({
          shopId: shop.shopId,
          serviceType: 'perm',
          name: '펌',
          listPrice: 80000,
          durationMinutes: 60,
          sortOrder: 1,
        })
        .returning({ id: menus.id });
      // 민지의 커트와 서연의 펌이 같이 든 시간대. 민지의 시간은 다른 예약으로 찼다
      const shared = await addWindow(tx, shop, '2026-11-01 13:00', '2026-11-01 14:00');
      await tx.update(slotWindowMenus).set(minji).where(eq(slotWindowMenus.windowId, shared));
      await tx.insert(slotWindowMenus).values({
        windowId: shared,
        menuId: perm.id,
        serviceType: 'perm',
        menuName: '펌',
        listPrice: 80000,
        durationMinutes: 60,
        discountRate: 10,
        salePrice: 72000,
        ...seoyeon,
      });
      await tx
        .insert(slots)
        .values(testSlot(shop, '13:00', '14:00', { status: 'reserved', ...minji }));
      // 서연의 서비스만 든 시간대와 디자이너를 정하지 않은 시간대
      const hers = await addWindow(tx, shop, '2026-11-01 15:00', '2026-11-01 16:00');
      await tx.update(slotWindowMenus).set(seoyeon).where(eq(slotWindowMenus.windowId, hers));
      const nobodys = await addWindow(tx, shop, '2026-11-01 17:00', '2026-11-01 18:00');
      const now = kst('2026-11-01 09:00');

      const me = designerScope(shop.shopId, minji.designerId!);
      const mine = await selectDashboardWindows(tx, me, from, now);
      expect(mine.map((window) => window.id)).toEqual([shared]);
      expect(mine[0].menus.map((menu) => menu.name)).toEqual(['커트']);
      // 다른 서비스가 같이 든 시간대라 수정·마감 대신 부분 마감만 한다(MEMBER-06)
      expect(mine[0].shared).toBe(true);
      expect(mine[0].state).toBe('full');

      const all = await selectDashboardWindows(tx, ownerScope(shop.shopId), from, now);
      expect(all.map((window) => window.id)).toEqual([shared, hers, nobodys]);
      expect(all[0].menus.map((menu) => menu.name).sort()).toEqual(['커트', '펌']);
      // 서연의 펌은 아직 들어갈 수 있어서 샵 전체로 보면 찬 시간대가 아니다
      expect(all[0].state).not.toBe('full');
      expect(all.map((window) => window.shared)).toEqual([false, false, false]);
    });
  });
});
