// 운영자 핵심 지표의 투리 전체 숫자를 실제 DB(TEST_DATABASE_URL)로 확인한다 (A-106).
// 기댓값은 docs/stage3-spec.md A-106 '지표 정의'에서 손으로 셌다.
// 모든 샵을 세므로, 동시에 도는 테스트가 진짜로 저장한 매물(2026-11-01)과 겹치지 않는 먼 날을 쓴다. 기간은 2035-03-10·11 이틀이다

import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import {
  customers,
  orders,
  profiles,
  reservationRatings,
  reservations,
  slotHoldLogs,
  slots,
  slotWindows,
} from '@/db/schema';

import {
  createTestCustomer,
  createTestReservation,
  createTestShop,
  createTestUser,
  testSlot,
  type TestShop,
} from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../tests/db/test-db';
import { getPlatformMetrics } from './platform-metrics';

/** 한국 시각. 예: kst('03-10 09:00') */
const kst = (monthDayTime: string) => {
  const [day, time] = monthDayTime.split(' ');
  return new Date(`2035-${day}T${time.length === 5 ? `${time}:00` : time}+09:00`);
};
const PERIOD = { from: kst('03-10 00:00'), to: kst('03-12 00:00'), now: kst('03-12 00:00') };
const HOUR_MS = 60 * 60 * 1000;

/** 매물 시각: 시작(한 시간짜리)과 게시 */
const times = (start: Date, publishAt = kst('01-01 00:00')) => ({
  startAt: start,
  endAt: new Date(start.getTime() + HOUR_MS),
  publishAt,
});

type ReservationInput = {
  start: Date;
  publishAt?: Date;
  bookedAt?: Date;
  status?: 'confirmed' | 'completed' | 'cancelled';
  reservation?: Partial<typeof reservations.$inferInsert>;
  order?: Partial<typeof orders.$inferInsert>;
};
/** 매물·주문·예약 한 벌. bookedAt은 예약이 확정된 때 */
async function book(tx: TestTx, shop: TestShop, customerId: string, input: ReservationInput) {
  const made = await createTestReservation(
    tx,
    shop,
    customerId,
    '09:00',
    '10:00',
    input.status ?? 'confirmed',
    { createdAt: input.bookedAt ?? kst('01-01 01:00'), ...input.reservation },
    times(input.start, input.publishAt),
  );
  if (input.order) await tx.update(orders).set(input.order).where(eq(orders.id, made.order.id));
  return made;
}

const slot = (shop: TestShop, start: Date, extra: Partial<typeof slots.$inferInsert> = {}) =>
  testSlot(shop, '09:00', '10:00', { ...times(start), ...extra });
const closed = (closedAt: Date) => ({ status: 'closed', closeReason: 'mistake', closedAt });

async function createWindow(
  tx: TestTx,
  shop: TestShop,
  publishAt: Date,
  extra: Partial<typeof slotWindows.$inferInsert> = {},
) {
  const [row] = await tx
    .insert(slotWindows)
    .values({
      shopId: shop.shopId,
      startAt: kst('03-20 13:00'),
      endAt: kst('03-20 18:00'),
      publishAt,
      status: 'published',
      createdBy: shop.createdBy,
      ...extra,
    })
    .returning({ id: slotWindows.id });
  return row.id;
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

describeDb('투리 전체 핵심 지표 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('아무것도 없으면 모두 0이고, 날짜별은 기간의 한국 날짜가 빠짐없이 있다', async () => {
    await withRollback(async (tx) => {
      const none = { slots: 0, windows: 0, reservations: 0 };
      expect(await getPlatformMetrics(tx, PERIOD)).toEqual({
        sales: { reservations: 0, bookingAmount: 0, paidAmount: 0, cancelledAmount: 0 },
        holds: { total: 0, paid: 0 },
        cancellations: {
          confirmed: 0,
          byActor: { customer: 0, owner_fault: 0, system: 0, admin: 0, agreed: 0 },
          autoCancelled: 0,
        },
        ratings: { total: 0, count: 0 },
        posted: { slots: 0, windows: 0 },
        activeShops: 0,
        exposure: { slots: 0, minutes: 0 },
        reuse: {
          platform: { customers: 0, returned: 0 },
          sameShop: { customers: 0, returned: 0 },
        },
        daily: [
          { date: '2035-03-10', ...none },
          { date: '2035-03-11', ...none },
        ],
      });
      // 끝이 하루 도중이면 그날도 넣는다
      const untilNoon = await getPlatformMetrics(tx, { ...PERIOD, to: kst('03-12 12:00') });
      expect(untilNoon.daily.map((day) => day.date)).toEqual([
        '2035-03-10',
        '2035-03-11',
        '2035-03-12',
      ]);
    });
  });

  it('거래액은 확정된 때로 세고, 취소·무효와 돌려준 옵션을 뺀다. 뺀 예약 금액은 따로 더하고 노쇼는 넣는다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const { customerId } = await createTestCustomer(tx);
      const reserve = (hour: string, bookedAt: string, input: Partial<ReservationInput> = {}) =>
        book(tx, shop, customerId, {
          start: kst(`03-20 ${hour}:00`),
          bookedAt: kst(bookedAt),
          ...input,
        });
      const visited = { status: 'completed', reservation: { visitResult: 'visited' } } as const;
      const skipped = { skippedOptionIds: ['option-1'], skippedOptionsAmount: 5000 };

      // 판매가 14,000 + 옵션 5,000 − 쿠폰 3,000
      await reserve('09', '03-10 00:00', {
        order: { optionsAmount: 5000, couponAmount: 3000, amount: 16000 },
      });
      // 노쇼는 넣는다
      await reserve('10', '03-10 12:00', {
        status: 'completed',
        reservation: { visitResult: 'no_show' },
      });
      // 옵션 5,000을 돌려줬다: 예약 금액 14,000, 결제액 16,000 − 5,000
      await reserve('11', '03-11 00:00', {
        ...visited,
        reservation: { ...visited.reservation, ...skipped },
        order: { optionsAmount: 5000, couponAmount: 3000, amount: 16000 },
      });
      // 결제액이 돌려줄 옵션보다 적으면 결제액까지만 돌려준다: 예약 금액 14,000, 결제액 0
      await reserve('12', '03-11 12:00', {
        ...visited,
        reservation: { ...visited.reservation, ...skipped },
        order: { optionsAmount: 5000, couponAmount: 16000, amount: 3000 },
      });
      // 뺀다: 손님 취소, 이용 완료 뒤 무효
      await reserve('13', '03-10 23:59:59', {
        status: 'cancelled',
        reservation: { cancelActor: 'customer' },
      });
      await reserve('14', '03-10 13:00', {
        ...visited,
        reservation: { ...visited.reservation, voidedAt: kst('03-21 09:00') },
        order: { optionsAmount: 2000, amount: 16000 },
      });
      // 기간 밖
      await reserve('15', '03-09 23:59:59');
      await reserve('16', '03-12 00:00');

      const metrics = await getPlatformMetrics(tx, PERIOD);
      expect(metrics.sales).toEqual({
        reservations: 6,
        bookingAmount: 61000,
        paidAmount: 41000,
        cancelledAmount: 30000,
      });
      // 확정된 예약 수와 날짜별 수는 취소돼도 센다
      expect(metrics.daily.map((day) => day.reservations)).toEqual([4, 2]);
    });
  });
  for (const name of [
    'none',
    'status',
    'void',
    'noshow',
    'booking-skip',
    'booking-option',
    'paid-skip',
    'paid-floor',
    'cancelled-all',
  ])
    it(`MUT ${name}`, async () => {
      (globalThis as { MUT?: string }).MUT = name;
      await withRollback(async (tx) => {
        const shop = await createTestShop(tx);
        const { customerId } = await createTestCustomer(tx);
        const reserve = (hour: string, bookedAt: string, input: Partial<ReservationInput> = {}) =>
          book(tx, shop, customerId, {
            start: kst(`03-20 ${hour}:00`),
            bookedAt: kst(bookedAt),
            ...input,
          });
        const visited = { status: 'completed', reservation: { visitResult: 'visited' } } as const;
        const skipped = { skippedOptionIds: ['option-1'], skippedOptionsAmount: 5000 };

        // 판매가 14,000 + 옵션 5,000 − 쿠폰 3,000
        await reserve('09', '03-10 00:00', {
          order: { optionsAmount: 5000, couponAmount: 3000, amount: 16000 },
        });
        // 노쇼는 넣는다
        await reserve('10', '03-10 12:00', {
          status: 'completed',
          reservation: { visitResult: 'no_show' },
        });
        // 옵션 5,000을 돌려줬다: 예약 금액 14,000, 결제액 16,000 − 5,000
        await reserve('11', '03-11 00:00', {
          ...visited,
          reservation: { ...visited.reservation, ...skipped },
          order: { optionsAmount: 5000, couponAmount: 3000, amount: 16000 },
        });
        // 결제액이 돌려줄 옵션보다 적으면 결제액까지만 돌려준다: 예약 금액 14,000, 결제액 0
        await reserve('12', '03-11 12:00', {
          ...visited,
          reservation: { ...visited.reservation, ...skipped },
          order: { optionsAmount: 5000, couponAmount: 16000, amount: 3000 },
        });
        // 뺀다: 손님 취소, 이용 완료 뒤 무효
        await reserve('13', '03-10 23:59:59', {
          status: 'cancelled',
          reservation: { cancelActor: 'customer' },
        });
        await reserve('14', '03-10 13:00', {
          ...visited,
          reservation: { ...visited.reservation, voidedAt: kst('03-21 09:00') },
          order: { optionsAmount: 2000, amount: 16000 },
        });
        // 기간 밖
        await reserve('15', '03-09 23:59:59');
        await reserve('16', '03-12 00:00');

        const metrics = await getPlatformMetrics(tx, PERIOD);
        expect(metrics.sales).toEqual({
          reservations: 6,
          bookingAmount: 61000,
          paidAmount: 41000,
          cancelledAmount: 30000,
        });
        // 확정된 예약 수와 날짜별 수는 취소돼도 센다
        expect(metrics.daily.map((day) => day.reservations)).toEqual([4, 2]);
      });
    });

  it('게시한 매물은 게시한 날로 세고 한 시술과 시간대를 나눈다. 게시 전에 마감한 것과 시간대에서 생긴 칸은 뺀다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const windowId = await createWindow(tx, shop, kst('03-11 09:00'));
      await createWindow(tx, shop, kst('03-11 09:00'), {
        ...closed(kst('03-11 08:59')),
        startAt: kst('03-21 13:00'),
        endAt: kst('03-21 18:00'),
      });
      await tx.insert(slots).values([
        slot(shop, kst('03-20 09:00'), { publishAt: kst('03-10 00:00') }),
        slot(shop, kst('03-20 10:00'), { publishAt: kst('03-10 23:59:59') }),
        // 게시한 뒤에 마감한 매물은 게시한 매물이다
        slot(shop, kst('03-20 11:00'), {
          publishAt: kst('03-11 00:00'),
          ...closed(kst('03-11 00:00')),
        }),
        slot(shop, kst('03-20 12:00'), {
          publishAt: kst('03-11 10:00'),
          ...closed(kst('03-11 09:59')),
        }),
        slot(shop, kst('03-20 13:00'), { publishAt: kst('03-11 10:00'), windowId }),
        slot(shop, kst('03-20 14:00'), { publishAt: kst('03-09 23:59:59') }),
        slot(shop, kst('03-20 15:00'), { publishAt: kst('03-12 00:00') }),
      ]);
      const { posted, daily } = await getPlatformMetrics(tx, PERIOD);
      expect(posted).toEqual({ slots: 3, windows: 1 });
      expect(daily).toEqual([
        { date: '2035-03-10', slots: 2, windows: 0, reservations: 0 },
        { date: '2035-03-11', slots: 1, windows: 1, reservations: 0 },
      ]);
    });
  });

  it('활성 샵은 기간 안에 한 시술이나 시간대를 하나라도 게시한 샵이고, 여러 개를 올려도 하나로 센다', async () => {
    await withRollback(async (tx) => {
      const [both, onlyWindow, onlySlot, notPublished, before] = [
        await createTestShop(tx),
        await createTestShop(tx),
        await createTestShop(tx),
        await createTestShop(tx),
        await createTestShop(tx),
      ];
      const inPeriod = { publishAt: kst('03-10 09:00') };
      await createWindow(tx, both, kst('03-10 09:00'));
      await createWindow(tx, onlyWindow, kst('03-10 09:00'));
      const windowId = await createWindow(tx, before, kst('03-09 09:00'));
      await tx.insert(slots).values([
        slot(both, kst('03-20 09:00'), inPeriod),
        slot(both, kst('03-20 10:00'), inPeriod),
        slot(onlySlot, kst('03-20 09:00'), inPeriod),
        slot(notPublished, kst('03-20 09:00'), { ...inPeriod, ...closed(kst('03-10 08:00')) }),
        // 손님이 고른 칸은 원장님이 올린 매물이 아니다
        slot(before, kst('03-20 13:00'), { ...inPeriod, windowId }),
      ]);
      expect((await getPlatformMetrics(tx, PERIOD)).activeShops).toBe(3);
    });
  });

  it('전환율은 기간 안에 시작해 끝난 홀딩만 센다. 시간이 다 된 홀딩은 넣고 아직 진행 중인 홀딩은 뺀다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const [held] = await tx
        .insert(slots)
        .values(slot(shop, kst('03-20 09:00')))
        .returning({ id: slots.id });
      const hold = (startedAt: Date, expiresAt: Date, endReason: 'paid' | 'released' | null) => ({
        slotId: held.id,
        startedAt,
        expiresAt,
        endReason,
        endedAt: endReason && startedAt,
      });
      const now = kst('03-11 12:00');
      await tx.insert(slotHoldLogs).values([
        hold(kst('03-10 00:00'), kst('03-10 00:10'), 'paid'),
        hold(kst('03-10 10:00'), kst('03-10 10:10'), 'released'),
        hold(kst('03-10 11:00'), kst('03-10 11:10'), null),
        // 딱 지금 끝난 홀딩은 끝난 것이다
        hold(kst('03-11 11:50'), now, null),
        // 진행 중
        hold(kst('03-11 11:51'), kst('03-11 12:01'), null),
        // 끝 시각이 남았어도 결제로 끝났으면 센다
        hold(kst('03-11 11:52'), kst('03-11 12:02'), 'paid'),
        // 기간 밖
        hold(kst('03-09 23:59:59'), kst('03-10 00:09:59'), 'paid'),
        hold(kst('03-12 00:00'), kst('03-12 00:10'), 'paid'),
      ]);
      expect((await getPlatformMetrics(tx, { ...PERIOD, now })).holds).toEqual({
        total: 5,
        paid: 2,
      });
    });
  });

  it('취소율은 서비스 시작이 기간 안인 예약을 취소한 쪽마다 센다. 예약 전에 저절로 취소된 결제는 따로 센다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const { customerId } = await createTestCustomer(tx);
      const reserve = (
        start: string,
        status: ReservationInput['status'],
        reservation: ReservationInput['reservation'] = {},
      ) => book(tx, shop, customerId, { start: kst(start), status, reservation });
      await reserve('03-10 00:00', 'confirmed');
      await reserve('03-10 09:00', 'completed', { visitResult: 'no_show' });
      await reserve('03-10 10:00', 'cancelled', { cancelActor: 'customer' });
      await reserve('03-10 11:00', 'cancelled', { cancelActor: 'customer' });
      await reserve('03-10 12:00', 'cancelled', { cancelActor: 'owner_fault' });
      await reserve('03-10 13:00', 'cancelled', { cancelActor: 'agreed' });
      // 시작 전에 무효로 한 예약은 운영자 취소이고, 이용 완료 뒤 무효는 취소가 아니다
      const voidedAt = kst('03-09 12:00');
      await reserve('03-10 14:00', 'cancelled', { cancelActor: 'admin', voidedAt });
      await reserve('03-10 15:00', 'completed', { visitResult: 'visited', voidedAt });
      // 기간 밖
      await reserve('03-09 23:00', 'cancelled', { cancelActor: 'customer' });
      await reserve('03-12 00:00', 'cancelled', { cancelActor: 'customer' });
      // 예약이 생기기 전에 취소된 결제
      const [unsold] = await tx
        .insert(slots)
        .values(slot(shop, kst('03-11 09:00')))
        .returning({ id: slots.id });
      await tx.insert(orders).values({
        paymentId: `test_${crypto.randomUUID()}`,
        slotId: unsold.id,
        customerId,
        salePrice: 14000,
        amount: 14000,
        refundPolicyVersion: 'test',
        refundPolicyAgreedAt: kst('03-09 12:00'),
        status: 'auto_cancelled',
      });
      expect((await getPlatformMetrics(tx, PERIOD)).cancellations).toEqual({
        confirmed: 8,
        byActor: { customer: 2, owner_fault: 1, system: 0, admin: 1, agreed: 1 },
        autoCancelled: 1,
      });
    });
  });

  it('만족도는 방문 처리 전에 남긴 별점도 넣고, 노쇼와 무효가 된 예약의 별점은 뺀다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const { customerId } = await createTestCustomer(tx);
      const rate = async (
        start: string,
        score: number,
        status: ReservationInput['status'],
        reservation: ReservationInput['reservation'] = {},
      ) => {
        const made = await book(tx, shop, customerId, { start: kst(start), status, reservation });
        await tx.insert(reservationRatings).values({ reservationId: made.reservation.id, score });
      };
      await rate('03-10 09:00', 5, 'completed', { visitResult: 'visited' });
      await rate('03-10 10:00', 4, 'confirmed');
      await rate('03-10 11:00', 1, 'completed', { visitResult: 'no_show' });
      await rate('03-10 12:00', 2, 'completed', {
        visitResult: 'visited',
        voidedAt: kst('03-11 12:00'),
      });
      await rate('03-09 12:00', 3, 'completed', { visitResult: 'visited' });
      expect((await getPlatformMetrics(tx, PERIOD)).ratings).toEqual({ total: 9, count: 2 });
    });
  });

  it('노출 시간은 게시된 때부터 예약·마감·시작 20분 전 중 이른 때까지이고 한 시술 매물만 센다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const { customerId } = await createTestCustomer(tx);
      const publishAt = kst('03-10 08:00');
      const windowId = await createWindow(tx, shop, publishAt);
      await tx.insert(slots).values([
        // 안 팔림: 8:00~11:40, 220분
        slot(shop, kst('03-10 12:00'), { publishAt }),
        // 8:30에 마감: 30분
        slot(shop, kst('03-10 14:00'), { publishAt, ...closed(kst('03-10 08:30')) }),
        // 예약을 받지 않는 때에 게시: 0분(빼지 않는다)
        slot(shop, kst('03-10 15:00'), { publishAt: kst('03-10 14:50') }),
        // 시간대에서 생긴 칸, 게시 전에 마감한 매물
        slot(shop, kst('03-10 16:00'), { publishAt, windowId }),
        slot(shop, kst('03-10 17:00'), { publishAt, ...closed(kst('03-10 07:00')) }),
      ]);
      // 9:00에 예약(나중에 취소): 60분
      await book(tx, shop, customerId, {
        start: kst('03-10 13:00'),
        publishAt,
        bookedAt: kst('03-10 09:00'),
        status: 'cancelled',
        reservation: { cancelActor: 'customer' },
      });
      expect((await getPlatformMetrics(tx, PERIOD)).exposure).toEqual({ slots: 4, minutes: 310 });
    });
  });

  it('재이용률은 첫 예약 뒤 60일이 기간 안에 끝나는 고객 중 60일 안에 다시 예약한 고객이다. 같은 샵은 따로 센다', async () => {
    await withRollback(async (tx) => {
      const [a, b] = [await createTestShop(tx), await createTestShop(tx)];
      let hour = 0;
      /** 예약한 때만 다르고 서비스 시각은 겹치지 않는 예약 */
      const booked = (
        shop: TestShop,
        customerId: string,
        bookedAt: string,
        status: ReservationInput['status'] = 'confirmed',
      ) =>
        book(tx, shop, customerId, {
          start: new Date(kst('06-01 00:00').getTime() + hour++ * HOUR_MS),
          bookedAt: kst(bookedAt),
          status,
          reservation: status === 'cancelled' ? { cancelActor: 'customer' } : {},
        });
      const customer = async () => (await createTestCustomer(tx)).customerId;

      // 기간(3/10~3/11)보다 60일 이른 1/9~1/10에 처음 예약한 고객만 본다
      const otherShop = await customer();
      await booked(a, otherShop, '01-09 10:00');
      await booked(b, otherShop, '03-10 10:00'); // 딱 60일: 다시 예약한 고객, 같은 샵은 아니다
      const often = await customer();
      await booked(a, often, '01-10 23:59:59');
      await booked(a, often, '02-01 10:00');
      await booked(a, often, '02-05 10:00'); // 여러 번 와도 한 명
      const late = await customer();
      await booked(a, late, '01-09 00:00');
      await booked(a, late, '03-10 00:00:01'); // 60일을 1초 넘김
      const cancelled = await customer();
      await booked(a, cancelled, '01-08 10:00', 'cancelled'); // 취소한 예약은 첫 예약이 아니다
      await booked(a, cancelled, '01-10 10:00');
      await booked(a, cancelled, '01-20 10:00', 'cancelled');
      const earlier = await customer();
      await booked(a, earlier, '01-08 23:59:59');
      await booked(a, earlier, '01-10 10:00'); // 첫 예약이 더 일러서 보지 않는다
      const later = await customer();
      await booked(a, later, '01-11 00:00');
      await booked(a, later, '01-12 10:00');
      // 다시 가입한 같은 사람은 한 명이다
      const hash = `test-${crypto.randomUUID()}`;
      await booked(a, await customerWithIdentity(tx, hash), '01-09 11:00');
      await booked(a, await customerWithIdentity(tx, hash), '01-20 10:00');

      expect((await getPlatformMetrics(tx, PERIOD)).reuse).toEqual({
        platform: { customers: 5, returned: 3 },
        sameShop: { customers: 5, returned: 2 },
      });
    });
  });
});
