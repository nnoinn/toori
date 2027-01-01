// 예약 현황 캘린더 조회가 그 샵의 보는 기간 예약만 고르는지 실제 DB로 본다(S-402).
// TEST_DATABASE_URL이 있을 때만 돈다(PR 자동 검사). docs/tech-guide.md 3-4 "DB 테스트"

import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { orders, slots } from '@/db/schema';

import {
  createTestCustomer,
  createTestReservation,
  createTestShop,
  designerNamed,
  designerScope,
  ownerScope,
  testSlot,
} from '../../../../../tests/db/fixtures';
import { closeTestDb, describeDb, withRollback } from '../../../../../tests/db/test-db';
import { selectScheduleBookings } from './schedule-store';

afterAll(closeTestDb);

/** 'YYYY-MM-DD HH:MM'(한국 시간) */
const kst = (value: string) => new Date(`${value.replace(' ', 'T')}:00+09:00`);

// 하루 보기(2026-11-01, testSlot 날짜)
const from = kst('2026-11-01 00:00');
const to = kst('2026-11-02 00:00');

describeDb('원장님 예약 현황 조회 (실제 DB)', () => {
  it('보는 기간에 시작하는 그 샵 예약을 시작 순서로 예약자 이름·상태와 같이 읽는다. 판매 전 매물과 노쇼·취소 예약은 없다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const other = await createTestShop(tx);
      const { customerId } = await createTestCustomer(tx);
      const now = kst('2026-11-01 15:30');
      const visited = { visitRecordedAt: kst('2026-11-01 14:00') };

      const upcoming = await createTestReservation(
        tx,
        shop,
        customerId,
        '17:00',
        '18:00',
        'confirmed',
      );
      const waiting = await createTestReservation(
        tx,
        shop,
        customerId,
        '15:00',
        '16:00',
        'confirmed',
      );
      const done = await createTestReservation(
        tx,
        shop,
        customerId,
        '13:00',
        '14:00',
        'completed',
        {
          visitResult: 'visited',
          ...visited,
        },
      );
      // 아래는 모두 빠진다: 노쇼, 취소, 전날과 보는 기간이 끝나는 시각(다음 날 0시)에 시작하는 예약, 다른 샵 예약, 팔리지 않은 매물
      await createTestReservation(tx, shop, customerId, '11:00', '12:00', 'completed', {
        visitResult: 'no_show',
        ...visited,
      });
      await createTestReservation(tx, shop, customerId, '12:00', '13:00', 'cancelled');
      await createTestReservation(
        tx,
        shop,
        customerId,
        '10:00',
        '11:00',
        'confirmed',
        {},
        {
          startAt: kst('2026-10-31 10:00'),
          endAt: kst('2026-10-31 11:00'),
        },
      );
      await createTestReservation(
        tx,
        shop,
        customerId,
        '10:00',
        '11:00',
        'confirmed',
        {},
        {
          startAt: kst('2026-11-02 00:00'),
          endAt: kst('2026-11-02 01:00'),
        },
      );
      await createTestReservation(tx, other, customerId, '10:00', '11:00', 'confirmed');
      await tx
        .insert(slots)
        .values([
          testSlot(shop, '19:00', '20:00'),
          testSlot(shop, '09:00', '10:00', { status: 'closed', closeReason: 'mistake' }),
        ]);

      const found = await selectScheduleBookings(tx, ownerScope(shop.shopId), { from, to, now });
      expect(found.map((row) => [row.id, row.startAt, row.state, row.customerName])).toEqual([
        [done.reservation.id, kst('2026-11-01 13:00').toISOString(), 'visited', '테스트 고객'],
        [
          waiting.reservation.id,
          kst('2026-11-01 15:00').toISOString(),
          'needsVisit',
          '테스트 고객',
        ],
        [upcoming.reservation.id, kst('2026-11-01 17:00').toISOString(), 'upcoming', '테스트 고객'],
      ]);
    });
  });

  it('예약할 때 적은 예약자가 계정과 다르면 그 예약자의 이름을, 남긴 예약자가 없으면 계정의 이름을 읽는다(#1248)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const { customerId } = await createTestCustomer(tx);
      const book = (start: string, end: string) =>
        createTestReservation(tx, shop, customerId, start, end, 'confirmed');
      const other = await book('10:00', '11:00');
      await book('12:00', '13:00');
      await tx.update(orders).set({ bookerName: '이예약' }).where(eq(orders.id, other.order.id));

      const found = await selectScheduleBookings(tx, ownerScope(shop.shopId), {
        from,
        to,
        now: kst('2026-11-01 09:00'),
      });
      expect(found.map((row) => row.customerName)).toEqual(['이예약', '테스트 고객']);
    });
  });

  it('손님이 고른 옵션과 예약 금액을 같이 읽고, 방문 처리 때 뺀 옵션은 이름과 금액에서 뺀다(S-111)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const { customerId } = await createTestCustomer(tx);
      const { slot, order } = await createTestReservation(
        tx,
        shop,
        customerId,
        '10:00',
        '11:00',
        'completed',
        {
          visitResult: 'visited',
          visitRecordedAt: kst('2026-11-01 11:00'),
          skippedOptionIds: ['clinic'],
          skippedOptionsAmount: 10000,
        },
      );
      await tx
        .update(orders)
        .set({
          extraOptions: [
            { id: 'long', name: '어깨 아래 기장', amount: 5000 },
            { id: 'clinic', name: '클리닉', amount: 10000 },
          ],
          optionsAmount: 15000,
          amount: slot.salePrice + 15000,
        })
        .where(eq(orders.id, order.id));

      const [row] = await selectScheduleBookings(tx, ownerScope(shop.shopId), {
        from,
        to,
        now: kst('2026-11-01 12:00'),
      });
      expect(row).toMatchObject({
        options: ['어깨 아래 기장'],
        amount: slot.salePrice + 5000,
        menuName: slot.menuName,
      });
    });
  });

  it('매물에 옮겨 적은 디자이너 이름을 같이 읽는다. 이름이 빈 매물은 null이다(#618)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const { customerId } = await createTestCustomer(tx);
      await createTestReservation(
        tx,
        shop,
        customerId,
        '10:00',
        '11:00',
        'confirmed',
        {},
        await designerNamed(tx, shop.shopId, '김민지 실장'),
      );
      await createTestReservation(tx, shop, customerId, '13:00', '14:00', 'confirmed');

      const found = await selectScheduleBookings(tx, ownerScope(shop.shopId), {
        from,
        to,
        now: kst('2026-11-01 08:00'),
      });
      expect(found.map((row) => [row.startAt, row.designerName])).toEqual([
        [kst('2026-11-01 10:00').toISOString(), '김민지 실장'],
        [kst('2026-11-01 13:00').toISOString(), null],
      ]);
    });
  });

  it('디자이너의 캘린더에는 자기 디자이너의 예약만 있고, 원장님과 매니저는 모두 본다(S-415, MEMBER-07)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx);
      const { customerId } = await createTestCustomer(tx);
      const minji = await designerNamed(tx, shop.shopId, '민지');
      const seoyeon = await designerNamed(tx, shop.shopId, '서연');
      const book = (start: string, end: string, designer = {}) =>
        createTestReservation(tx, shop, customerId, start, end, 'confirmed', {}, designer);
      await book('10:00', '11:00', seoyeon);
      await book('14:00', '15:00', minji);
      await book('16:00', '17:00');
      const range = { from, to, now: kst('2026-11-01 09:00') };

      const me = designerScope(shop.shopId, minji.designerId!);
      const mine = await selectScheduleBookings(tx, me, range);
      expect(mine.map((row) => [row.designerName, row.startAt])).toEqual([
        ['민지', kst('2026-11-01 14:00').toISOString()],
      ]);
      for (const role of ['owner', 'manager'] as const) {
        const all = await selectScheduleBookings(tx, { ...me, role }, range);
        expect(
          all.map((row) => row.designerName),
          role,
        ).toEqual(['서연', '민지', null]);
      }
    });
  });
});
