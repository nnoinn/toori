// 매물·예약 조회(A-103)를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// 상태 거르기, 확인 필요, 검색, 쪽 나누기, 계산한 매물 상태, 예약 상세, 매물 상세를 본다. 시드와 섞이지 않게 내가 만든 줄만 비교한다.

import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import {
  adminActions,
  adminProfiles,
  customers,
  disputes,
  orders,
  refunds,
  reservations,
  settlementItems,
  settlements,
  shops,
  slots,
  slotWindows,
} from '@/db/schema';

import {
  createManyTestReservations,
  createTestCustomer,
  createTestReservation,
  createTestShop,
  createTestUser,
  testSlot,
} from '../../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../../tests/db/test-db';
import { ADMIN_PAGE_SIZE } from '../lookup';
import type { ListSort } from '../list-sort';
import { RESERVATION_SORT, SLOT_SORT } from './format';
import {
  selectReservationDetail,
  selectReservations,
  selectSlotDetail,
  selectSlots,
} from './queries';

const unique = (prefix: string) => `${prefix}${crypto.randomUUID().slice(0, 8)}`;
/** testSlot의 시작(2026-11-01)보다 앞 */
const BEFORE_START = new Date('2026-10-31T00:00:00+09:00');
const AFTER_START = new Date('2026-11-02T00:00:00+09:00');

/** 한 샵에 같은 시각의 취소된 예약·매물 41건. 같은 샵의 다른 상태와 다른 샵의 취소도 하나씩 있다 */
async function seedPages(tx: TestTx) {
  const shopName = unique('쪽예약샵');
  const shop = await createTestShop(tx, { status: 'approved', name: shopName });
  const { customerId } = await createTestCustomer(tx);
  const count = 2 * ADMIN_PAGE_SIZE + 1;
  const made = await createManyTestReservations(tx, shop, customerId, count);
  // 같은 샵의 다른 상태와 다른 샵의 취소는 세지 않는다
  await createTestReservation(tx, shop, customerId, '11:00', '12:00', 'confirmed');
  const other = await createTestShop(tx, { status: 'approved', name: unique('다른샵') });
  await createTestReservation(tx, other, customerId, '09:00', '10:00', 'cancelled');
  const sizes = [ADMIN_PAGE_SIZE, ADMIN_PAGE_SIZE, 1];
  return { shopName, count, made, sizes };
}

/** 표 제목 정렬을 모두(열마다 오름차순과 내림차순) */
const everySort = <Column extends string>(columns: Record<Column, unknown>): ListSort<Column>[] =>
  (Object.keys(columns) as Column[]).flatMap((column) => [
    { column, direction: 'asc' as const },
    { column, direction: 'desc' as const },
  ]);

/**
 * 거르기와 정렬(#1075)을 보는 예약 넷. 단원구 '가' 샵에 a·c, 상록구 '나' 샵에 b·d
 * | | 예약한 시각 | 서비스 시작 | 정가·할인·판매가 | 고객 |
 * | a | 10/30 0:00 | 11/2 23:00 | 20,000·30%·14,000 | 나손님 |
 * | b | 10/30 23:59:59 | 11/3 0:00 | 50,000·10%·45,000 | 가손님 |
 * | c | 10/31 0:00 | 11/1 10:00 | 30,000·50%·15,000 | 가손님 |
 * | d | 10/29 23:59:59 | 11/5 10:00 | 20,000·10%·18,000 | 나손님 |
 * a는 10,000원짜리 옵션을 같이 결제해서(S-111) 결제액이 24,000원이다. 나머지는 판매가와 같다
 */
async function seedFiltered(tx: TestTx) {
  const key = unique('거르기');
  const approved = { status: 'approved' } as const;
  const ga = await createTestShop(tx, { ...approved, name: `${key} 가` });
  const na = await createTestShop(tx, {
    ...approved,
    name: `${key} 나`,
    sigungu: '안산시 상록구',
    sigunguCode: '41271',
  });
  const customerNamed = async (name: string) => {
    const { customerId } = await createTestCustomer(tx);
    await tx.update(customers).set({ name }).where(eq(customers.id, customerId));
    return customerId;
  };
  const gaCustomer = await customerNamed('가손님');
  const naCustomer = await customerNamed('나손님');
  const make = (
    shop: typeof ga,
    customerId: string,
    bookedAt: string,
    startAt: string,
    [listPrice, discountRate, salePrice]: [number, number, number],
  ) => {
    const start = new Date(`${startAt}+09:00`);
    return createTestReservation(
      tx,
      shop,
      customerId,
      '10:00',
      '11:00',
      'confirmed',
      { createdAt: new Date(`${bookedAt}+09:00`) },
      {
        startAt: start,
        endAt: new Date(start.getTime() + 60 * 60 * 1000),
        listPrice,
        discountRate,
        salePrice,
      },
    );
  };
  const made = {
    a: await make(
      ga,
      naCustomer,
      '2026-10-30T00:00:00',
      '2026-11-02T23:00:00',
      [20_000, 30, 14_000],
    ),
    b: await make(
      na,
      gaCustomer,
      '2026-10-30T23:59:59',
      '2026-11-03T00:00:00',
      [50_000, 10, 45_000],
    ),
    c: await make(
      ga,
      gaCustomer,
      '2026-10-31T00:00:00',
      '2026-11-01T10:00:00',
      [30_000, 50, 15_000],
    ),
    d: await make(
      na,
      naCustomer,
      '2026-10-29T23:59:59',
      '2026-11-05T10:00:00',
      [20_000, 10, 18_000],
    ),
  };
  await tx
    .update(orders)
    .set({ optionsAmount: 10_000, amount: 24_000 })
    .where(eq(orders.id, made.a.order.id));
  const names = new Map(
    Object.entries(made).flatMap(([name, { reservation, slot }]) => [
      [reservation.id, name],
      [slot.id, name],
    ]),
  );
  /** 읽은 순서대로 이름을 붙인다. 예: 'cba' */
  const order = (ids: string[]) => ids.map((id) => names.get(id)).join('');
  return { key, order };
}

describeDb('매물·예약 조회 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('예약을 상태와 확인 필요로 거른다', async () => {
    await withRollback(async (tx) => {
      const shopName = unique('거르는샵');
      const shop = await createTestShop(tx, { status: 'approved', name: shopName });
      const { customerId } = await createTestCustomer(tx);
      const make = (start: string, end: string, status: 'confirmed' | 'completed' | 'cancelled') =>
        createTestReservation(tx, shop, customerId, start, end, status);
      const confirmed = await make('10:00', '11:00', 'confirmed');
      const cancelled = await make('11:00', '12:00', 'cancelled');
      const visited = await createTestReservation(
        tx,
        shop,
        customerId,
        '12:00',
        '13:00',
        'completed',
        { visitResult: 'visited' },
      );
      const noShow = await createTestReservation(
        tx,
        shop,
        customerId,
        '13:00',
        '14:00',
        'completed',
        { visitResult: 'no_show' },
      );
      // 노쇼로 처리한 뒤 이의제기에서 원장님 사정 취소로 바꾼 예약(A-104). 노쇼가 아니라 취소에 나온다
      const changed = await createTestReservation(
        tx,
        shop,
        customerId,
        '14:00',
        '15:00',
        'cancelled',
        { visitResult: 'no_show', cancelActor: 'owner_fault' },
      );
      await tx.insert(refunds).values({
        orderId: cancelled.order.id,
        reservationId: cancelled.reservation.id,
        reason: 'customer_cancel',
        status: 'done',
        band: 'over_24h',
        penaltyRate: 30,
        refundAmount: 9_800,
        penaltyAmount: 4_200,
        reviewReason: '확인해 주세요',
        processedAt: BEFORE_START,
      });

      const mine = new Set(
        [confirmed, cancelled, visited, noShow, changed].map(({ reservation }) => reservation.id),
      );
      const ids = async (filter: Parameters<typeof selectReservations>[1]['filter']) =>
        (
          await selectReservations(tx, {
            filter,
            query: shopName,
            sort: { column: 'start', direction: 'desc' },
          })
        ).rows
          .map((row) => row.reservationId)
          .filter((id) => mine.has(id));

      expect(await ids('confirmed')).toEqual([confirmed.reservation.id]);
      expect(await ids('cancelled')).toEqual([changed.reservation.id, cancelled.reservation.id]);
      expect(await ids('completed')).toEqual([visited.reservation.id]);
      expect(await ids('no_show')).toEqual([noShow.reservation.id]);
      expect(await ids('review')).toEqual([cancelled.reservation.id]);
      // 시작 시각이 늦은 순서
      expect(await ids('all')).toEqual([
        changed.reservation.id,
        noShow.reservation.id,
        visited.reservation.id,
        cancelled.reservation.id,
        confirmed.reservation.id,
      ]);

      const { rows } = await selectReservations(tx, { filter: 'all', query: shopName });
      const flag = (id: string) => rows.find((row) => row.reservationId === id)?.needsReview;
      expect(flag(cancelled.reservation.id)).toBe(true);
      expect(flag(confirmed.reservation.id)).toBe(false);
    });
  });

  it('예약 목록 정렬: 기본은 예약한 시각이 늦은 것부터이고, 표 제목마다 오름차순과 내림차순으로 고른다. 값이 같으면 최근에 예약한 것부터다(#360 1번, #1075)', async () => {
    await withRollback(async (tx) => {
      const { key, order } = await seedFiltered(tx);
      const read = async (sort?: ListSort<keyof typeof RESERVATION_SORT.columns>) => {
        const { rows } = await selectReservations(tx, { filter: 'all', query: key, sort });
        return order(rows.map((row) => row.reservationId));
      };
      expect(await read()).toBe('cbad');
      const orders = [];
      for (const sort of everySort(RESERVATION_SORT.columns)) {
        orders.push(`${sort.column} ${sort.direction} ${await read(sort)}`);
      }
      expect(orders).toEqual([
        'booked asc dabc',
        'booked desc cbad',
        'shop asc cabd',
        'shop desc bdca',
        'customer asc cbad',
        'customer desc adcb',
        'start asc cabd',
        'start desc dbac',
        'amount asc cdab',
        'amount desc badc',
      ]);

      const { rows } = await selectReservations(tx, { filter: 'all', query: key });
      expect(rows[0].bookedAt).toEqual(new Date('2026-10-31T00:00:00+09:00'));
    });
  });

  it('예약을 예약한 날이나 서비스 날의 기간(한국 날짜, 시작일과 끝일 포함)과 샵의 지역으로 거르고, 전체 수도 맞는 것만 센다(#1075)', async () => {
    await withRollback(async (tx) => {
      const { key, order } = await seedFiltered(tx);
      const read = async (input: Partial<Parameters<typeof selectReservations>[1]>) => {
        const { rows, total } = await selectReservations(tx, {
          filter: 'all',
          query: key,
          ...input,
        });
        expect(total).toBe(rows.length);
        return order(rows.map((row) => row.reservationId));
      };
      expect(await read({ from: '2026-10-30', to: '2026-10-30' })).toBe('ba');
      expect(await read({ from: '2026-10-31' })).toBe('c');
      expect(await read({ to: '2026-10-29' })).toBe('d');
      expect(await read({ by: 'booked', from: '2026-10-30' })).toBe('cba');
      expect(await read({ by: 'service', from: '2026-11-02', to: '2026-11-02' })).toBe('a');
      expect(await read({ by: 'service', from: '2026-11-03' })).toBe('bd');
      expect(await read({ region: '41273' })).toBe('ca');
      expect(await read({ region: '41271', from: '2026-10-30' })).toBe('b');
      expect(await read({ region: '41273', filter: 'cancelled' })).toBe('');
      expect(await read({ from: null, to: null, region: null })).toBe('cbad');
    });
  });

  it('매물 목록 정렬: 기본은 시작이 늦은 것부터이고, 표 제목마다 오름차순과 내림차순으로 고른다. 값이 같으면 시작이 늦은 것부터다(#1075)', async () => {
    await withRollback(async (tx) => {
      const { key, order } = await seedFiltered(tx);
      const read = async (sort?: ListSort<keyof typeof SLOT_SORT.columns>) => {
        const input = { filter: 'all', query: key, now: BEFORE_START, sort } as const;
        return order((await selectSlots(tx, input)).rows.map((row) => row.slotId));
      };
      expect(await read()).toBe('dbac');
      const orders = [];
      for (const sort of everySort(SLOT_SORT.columns)) {
        orders.push(`${sort.column} ${sort.direction} ${await read(sort)}`);
      }
      expect(orders).toEqual([
        'shop asc acdb',
        'shop desc dbac',
        'start asc cabd',
        'start desc dbac',
        'list asc dacb',
        'list desc bcda',
        'discount asc dbac',
        'discount desc cadb',
        'sale asc acdb',
        'sale desc bdca',
      ]);
    });
  });

  it('매물을 서비스 날의 기간(한국 날짜)과 샵의 지역으로 거르고, 전체 수도 맞는 것만 센다(#1075)', async () => {
    await withRollback(async (tx) => {
      const { key, order } = await seedFiltered(tx);
      const read = async (input: Partial<Parameters<typeof selectSlots>[1]>) => {
        const { rows, total } = await selectSlots(tx, {
          filter: 'all',
          query: key,
          now: BEFORE_START,
          ...input,
        });
        expect(total).toBe(rows.length);
        return order(rows.map((row) => row.slotId));
      };
      expect(await read({ from: '2026-11-02', to: '2026-11-02' })).toBe('a');
      expect(await read({ from: '2026-11-03' })).toBe('db');
      expect(await read({ to: '2026-11-01' })).toBe('c');
      expect(await read({ region: '41273' })).toBe('ac');
      expect(await read({ region: '41271', to: '2026-11-04' })).toBe('b');
    });
  });

  it('예약을 예약번호·샵 이름·고객 이름·닉네임 일부로 찾고(원장님이 보는 예약자 이름으로도), % 는 글자 그대로 찾는다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const { customerId } = await createTestCustomer(tx);
      const { reservation } = await createTestReservation(
        tx,
        shop,
        customerId,
        '10:00',
        '11:00',
        'confirmed',
      );
      const shopName = unique('찾는샵');
      const nickname = unique('찾는고객');
      const name = unique('찾는이름');
      await tx.update(shops).set({ name: shopName }).where(eq(shops.id, shop.shopId));
      await tx.update(customers).set({ name, nickname }).where(eq(customers.id, customerId));

      for (const query of [reservation.code.toLowerCase(), shopName, nickname, name]) {
        const { rows } = await selectReservations(tx, { filter: 'all', query });
        expect(rows.map((row) => row.reservationId)).toEqual([reservation.id]);
        expect(rows[0]).toMatchObject({
          code: reservation.code,
          shopName,
          bookerName: name,
          customerNickname: nickname,
          menuName: '커트',
          amount: 14_000,
          needsReview: false,
        });
      }
      const { rows } = await selectReservations(tx, { filter: 'all', query: `%${unique('없음')}` });
      expect(rows).toEqual([]);
    });
  });

  it('예약과 매물은 띄어쓰기를 보지 않고, 낱말마다 샵 이름이나 메뉴에서 찾는다. 메뉴만 바꿔 부르는 말과 종류로도 찾는다(#1075)', async () => {
    await withRollback(async (tx) => {
      const key = unique('띄어');
      const shop = await createTestShop(tx, { status: 'approved', name: `${key} 컬러 헤어` });
      const { customerId } = await createTestCustomer(tx);
      const cut = await createTestReservation(tx, shop, customerId, '10:00', '11:00', 'confirmed');
      const dye = await createTestReservation(
        tx,
        shop,
        customerId,
        '11:00',
        '12:00',
        'confirmed',
        {},
        { serviceType: 'color', menuName: '전체 톤 다운' },
      );
      const root = await createTestReservation(
        tx,
        shop,
        customerId,
        '12:00',
        '13:00',
        'confirmed',
        {},
        { serviceType: 'color', menuName: '뿌리 염색' },
      );
      // 서비스 시작이 빠른 순
      const booked = async (query: string) =>
        (
          await selectReservations(tx, {
            filter: 'all',
            query,
            sort: { column: 'start', direction: 'asc' },
          })
        ).rows.map((row) => row.code);
      const listed = async (query: string) =>
        (await selectSlots(tx, { filter: 'all', query, now: BEFORE_START })).rows
          .map((row) => row.slotId)
          .toReversed();
      const codes = [cut, dye, root].map((made) => made.reservation.code);
      const slotIds = [cut, dye, root].map((made) => made.slot.id);

      // 이름의 띄어쓰기가 달라도 찾는다
      expect(await booked(`${key}컬러헤어`)).toEqual(codes);
      expect(await listed(`${key}컬러헤어`)).toEqual(slotIds);
      // 샵 이름과 메뉴에 하나씩 맞는다. '컷'은 메뉴 '커트'를 찾는다
      expect(await booked(`${key} 컷`)).toEqual([cut.reservation.code]);
      expect(await listed(`${key} 컷`)).toEqual([cut.slot.id]);
      expect(await booked(`톤다운 ${key}`)).toEqual([dye.reservation.code]);
      expect(await booked(`${key} 뿌염`)).toEqual([root.reservation.code]);
      expect(await listed(`${key} 뿌염`)).toEqual([root.slot.id]);
      // '염색'은 메뉴 이름에 없어도 그 종류의 매물을 찾는다. 샵 이름의 '컬러'는 바꿔 부르는 말로 찾지 않아 커트는 나오지 않는다
      expect(await booked(`${key} 염색`)).toEqual([dye.reservation.code, root.reservation.code]);
      expect(await listed(`${key} 염색`)).toEqual([dye.slot.id, root.slot.id]);
      // 낱말 하나라도 맞는 곳이 없으면 나오지 않는다
      expect(await booked(`${key} 네일아트`)).toEqual([]);
      // 예약번호 일부와 샵 이름을 같이 적어도 찾는다
      expect(await booked(`${key} ${cut.reservation.code.slice(-6)}`)).toEqual([
        cut.reservation.code,
      ]);
      // 하이픈만 적으면 모든 예약번호에 맞는 것이 아니라 그 글자를 찾는다
      expect(await booked(`${key} -`)).toEqual([]);
    });
  });

  it('예약을 20건씩 쪽으로 나눠 끝까지 준다. 시각이 모두 같아도 정렬마다 겹치거나 빠지지 않고, 전체 수는 상태·검색에 맞는 것만 센다(#1010)', async () => {
    await withRollback(async (tx) => {
      const { shopName, count, made, sizes } = await seedPages(tx);
      // 예약한 시각과 서비스 시작이 모두 같으면 예약번호 순이다
      const codes = made.map((row) => row.code).toSorted();
      for (const sort of everySort(RESERVATION_SORT.columns)) {
        const read = (page: number) =>
          selectReservations(tx, { filter: 'cancelled', query: shopName, sort, page });
        const pages = [await read(1), await read(2), await read(3)];
        expect(
          pages.map((page) => page.rows.length),
          `${sort.column} ${sort.direction}`,
        ).toEqual(sizes);
        expect(pages[1]).toMatchObject({ total: count, page: 2, pageCount: 3 });
        expect(
          pages.flatMap((page) => page.rows.map((row) => row.code)),
          `${sort.column} ${sort.direction}`,
        ).toEqual(codes);
        // 없는 쪽을 달라고 하면 마지막 쪽이다
        expect(await read(99)).toEqual(pages[2]);
      }
    });
  });

  it('매물을 20건씩 쪽으로 나눠 끝까지 준다. 시작 시각이 모두 같아도 정렬마다 겹치거나 빠지지 않고, 전체 수는 상태·검색에 맞는 것만 센다(#1010)', async () => {
    await withRollback(async (tx) => {
      const { shopName, count, made, sizes } = await seedPages(tx);
      const slotIds = made.map((row) => row.slotId).toSorted();
      for (const sort of everySort(SLOT_SORT.columns)) {
        const readSlots = (page: number) =>
          selectSlots(tx, { filter: 'cancelled', query: shopName, now: BEFORE_START, sort, page });
        const pages = [await readSlots(1), await readSlots(2), await readSlots(3)];
        const name = `${sort.column} ${sort.direction}`;
        expect(
          pages.map((page) => page.rows.length),
          name,
        ).toEqual(sizes);
        expect(pages[1]).toMatchObject({ total: count, page: 2, pageCount: 3 });
        expect(
          pages.flatMap((page) => page.rows.map((row) => row.slotId)),
          name,
        ).toEqual(slotIds);
        expect(await readSlots(99)).toEqual(pages[2]);
      }
    });
  });

  it('매물은 지금 시각으로 계산한 상태로 거른다(팔리지 않고 시작이 지나면 마감)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const menuName = unique('메뉴');
      const [slot] = await tx
        .insert(slots)
        .values(testSlot(shop, '10:00', '11:00', { menuName }))
        .returning();
      const ids = async (filter: Parameters<typeof selectSlots>[1]['filter'], now: Date) =>
        (await selectSlots(tx, { filter, query: menuName, now })).rows.map((row) => row.slotId);

      expect(await ids('published', BEFORE_START)).toEqual([slot.id]);
      expect(await ids('closed', BEFORE_START)).toEqual([]);
      expect(await ids('published', AFTER_START)).toEqual([]);
      expect(await ids('closed', AFTER_START)).toEqual([slot.id]);
      expect(await ids('all', AFTER_START)).toEqual([slot.id]);

      const {
        rows: [row],
      } = await selectSlots(tx, { filter: 'all', query: menuName, now: BEFORE_START });
      expect(row).toMatchObject({
        shopId: shop.shopId,
        listPrice: 20_000,
        discountRate: 30,
        salePrice: 14_000,
        status: 'published',
        holdCustomerId: null,
      });
    });
  });

  it('결제 없이 비운 시간대 칸(hold_released)은 어느 상태로 걸러도 보이지 않고, 다른 사유로 마감한 매물은 보인다(#308 ④)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const menuName = unique('메뉴');
      const closed = { menuName, status: 'closed' as const, closedAt: BEFORE_START };
      const [, mistake] = await tx
        .insert(slots)
        .values([
          testSlot(shop, '10:00', '11:00', { ...closed, closeReason: 'hold_released' }),
          testSlot(shop, '12:00', '13:00', { ...closed, closeReason: 'mistake' }),
        ])
        .returning();
      for (const filter of ['all', 'closed'] as const) {
        const { rows } = await selectSlots(tx, { filter, query: menuName, now: BEFORE_START });
        expect(rows.map((row) => row.slotId)).toEqual([mistake.id]);
      }
    });
  });

  it('손님이 결제 중인 시간대 칸(아직 예약 전)은 보이지 않고, 결제가 끝난 시간대 칸은 보인다(#308 ③)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const menuName = unique('시간대');
      const [window] = await tx
        .insert(slotWindows)
        .values({
          shopId: shop.shopId,
          startAt: new Date('2026-11-01T13:00:00+09:00'),
          endAt: new Date('2026-11-01T18:00:00+09:00'),
          publishAt: new Date('2026-10-30T10:00:00+09:00'),
          status: 'published',
          createdBy: shop.createdBy,
        })
        .returning({ id: slotWindows.id });
      const [, reserved] = await tx
        .insert(slots)
        .values([
          testSlot(shop, '13:00', '14:00', { menuName, windowId: window.id }),
          testSlot(shop, '14:00', '15:00', { menuName, windowId: window.id, status: 'reserved' }),
        ])
        .returning();
      const { rows } = await selectSlots(tx, { filter: 'all', query: menuName, now: BEFORE_START });
      expect(rows.map((row) => row.slotId)).toEqual([reserved.id]);
    });
  });

  it('예약자를 따로 적은 예약(#1248)은 목록에 예약자 이름을 보여 주고 예약자·고객 이름 어느 쪽으로도 찾고 예약자 이름으로 정렬한다. 상세는 둘을 따로 읽는다', async () => {
    await withRollback(async (tx) => {
      const shopName = unique('예약자샵');
      const shop = await createTestShop(tx, { status: 'approved', name: shopName });
      const key = unique('');
      const book = async (start: string, end: string, account: string, booker: string | null) => {
        const { customerId } = await createTestCustomer(tx);
        await tx.update(customers).set({ name: account }).where(eq(customers.id, customerId));
        const made = await createTestReservation(tx, shop, customerId, start, end, 'confirmed');
        await tx
          .update(orders)
          .set({ bookerName: booker, bookerPhone: booker && '000-1111-2222' })
          .where(eq(orders.id, made.order.id));
        return made.reservation.id;
      };
      const other = await book('10:00', '11:00', `가계정${key}`, `하예약${key}`);
      const same = await book('11:00', '12:00', `나계정${key}`, null);

      const find = async (
        query: string,
        sort?: ListSort<keyof typeof RESERVATION_SORT.columns>,
      ) => {
        const { rows, total } = await selectReservations(tx, { filter: 'all', query, sort });
        expect(total).toBe(rows.length);
        return rows.map((row) => [row.reservationId, row.bookerName]);
      };
      const otherRow = [other, `하예약${key}`];
      const sameRow = [same, `나계정${key}`];
      expect(await find(`하예약${key}`)).toEqual([otherRow]);
      expect(await find(`가계정${key}`)).toEqual([otherRow]);
      expect(await find(shopName, { column: 'customer', direction: 'asc' })).toEqual([
        sameRow,
        otherRow,
      ]);

      expect(await selectReservationDetail(tx, other)).toMatchObject({
        customerName: `가계정${key}`,
        bookerName: `하예약${key}`,
      });
      expect(await selectReservationDetail(tx, same)).toMatchObject({
        customerName: `나계정${key}`,
        bookerName: `나계정${key}`,
      });
    });
  });

  it('예약 상세는 고객 이름(원장님이 보는 예약자 이름)·결제·환불 기록을 읽고, 없는 예약은 null', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const { customerId } = await createTestCustomer(tx);
      await tx.update(customers).set({ name: '테스트 박세나' }).where(eq(customers.id, customerId));
      const { reservation, order } = await createTestReservation(
        tx,
        shop,
        customerId,
        '10:00',
        '11:00',
        'cancelled',
        { cancelActor: 'customer', hoursBeforeStartAtCancel: 30 },
      );
      await tx.insert(refunds).values({
        orderId: order.id,
        reservationId: reservation.id,
        reason: 'customer_cancel',
        status: 'done',
        band: 'over_24h',
        penaltyRate: 30,
        refundAmount: 9_800,
        penaltyAmount: 4_200,
        pgCancellationId: 'c-1',
        reviewReason: '금액이 달라요',
        processedAt: BEFORE_START,
      });

      expect(await selectReservationDetail(tx, reservation.id)).toMatchObject({
        code: reservation.code,
        status: 'cancelled',
        cancelActor: 'customer',
        hoursBeforeStartAtCancel: 30,
        customerId,
        customerName: '테스트 박세나',
        customerNickname: '테스트 고객',
        shopId: shop.shopId,
        menuName: '커트',
        paymentId: order.paymentId,
        orderStatus: 'confirmed',
        salePrice: 14_000,
        couponAmount: 0,
        amount: 14_000,
        refunds: [
          {
            reason: 'customer_cancel',
            status: 'done',
            band: 'over_24h',
            penaltyRate: 30,
            refundAmount: 9_800,
            penaltyAmount: 4_200,
            pgCancellationId: 'c-1',
            reviewReason: '금액이 달라요',
            processedAt: BEFORE_START,
          },
        ],
        dispute: null,
      });
      expect(await selectReservationDetail(tx, crypto.randomUUID())).toBeNull();
    });
  });

  it('예약 상세는 손님이 고른 옵션(주문에 복사한 것)과 방문 처리 때 뺀 옵션을 읽는다(S-111 ②). 고르지 않았으면 빈 목록·0', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const { customerId } = await createTestCustomer(tx);
      const plain = await createTestReservation(
        tx,
        shop,
        customerId,
        '09:00',
        '10:00',
        'confirmed',
      );
      const { reservation, order } = await createTestReservation(
        tx,
        shop,
        customerId,
        '10:00',
        '11:00',
        'completed',
      );
      const LONG = { id: 'opt-long', name: '기장 추가', amount: 5_000, group: '기장' };
      const CLINIC = { id: 'opt-clinic', name: '클리닉', amount: 10_000 };
      await tx
        .update(orders)
        .set({ extraOptions: [LONG, CLINIC], optionsAmount: 15_000 })
        .where(eq(orders.id, order.id));
      await tx
        .update(reservations)
        .set({
          visitResult: 'visited',
          skippedOptionIds: ['opt-clinic'],
          skippedOptionsAmount: 10_000,
        })
        .where(eq(reservations.id, reservation.id));

      expect(await selectReservationDetail(tx, reservation.id)).toMatchObject({
        extraOptions: [LONG, CLINIC],
        optionsAmount: 15_000,
        skippedOptionIds: ['opt-clinic'],
        skippedOptionsAmount: 10_000,
      });
      expect(await selectReservationDetail(tx, plain.reservation.id)).toMatchObject({
        extraOptions: [],
        optionsAmount: 0,
        skippedOptionIds: [],
        skippedOptionsAmount: 0,
      });
    });
  });

  it('예약 상세는 그 예약의 이의제기(있으면 id·상태·결론)를 같이 읽는다(A-104, 이의제기 등록 버튼 대신 그 상세로)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const { customerId } = await createTestCustomer(tx);
      const { reservation } = await createTestReservation(
        tx,
        shop,
        customerId,
        '10:00',
        '11:00',
        'completed',
        { visitResult: 'visited', visitRecordedAt: BEFORE_START },
      );
      const [dispute] = await tx
        .insert(disputes)
        .values({
          reservationId: reservation.id,
          type: 'after_start',
          content: '시술이 약속과 달랐어요',
          status: 'open',
          channel: 'app',
          receivedAt: BEFORE_START,
        })
        .returning({ id: disputes.id });
      expect((await selectReservationDetail(tx, reservation.id))?.dispute).toEqual({
        disputeId: dispute.id,
        status: 'open',
        outcome: null,
      });
    });
  });

  it('예약 상세는 정산에 묶였는지(그 주문의 정산 줄이 있는지)를 같이 읽는다(#373 ③, 묶인 뒤에는 노쇼를 되돌리지 않는다)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const { customerId } = await createTestCustomer(tx);
      const made = await createTestReservation(
        tx,
        shop,
        customerId,
        '10:00',
        '11:00',
        'completed',
        {
          visitResult: 'no_show',
          visitRecordedAt: BEFORE_START,
        },
      );
      const other = await createTestReservation(
        tx,
        shop,
        customerId,
        '11:00',
        '12:00',
        'completed',
        {
          visitResult: 'visited',
          visitRecordedAt: BEFORE_START,
        },
      );
      expect((await selectReservationDetail(tx, made.reservation.id))?.settlementBundled).toBe(
        false,
      );

      const [settlement] = await tx
        .insert(settlements)
        .values({
          shopId: shop.shopId,
          periodStart: '2026-10-30',
          periodEnd: '2026-11-05',
          itemCount: 1,
          totalBaseAmount: 14_000,
          totalFeeAmount: 0,
          penaltyDeducted: 0,
          payoutAmount: 13_538,
          status: 'pending',
        })
        .returning({ id: settlements.id });
      await tx.insert(settlementItems).values({
        shopId: shop.shopId,
        orderId: made.order.id,
        kind: 'no_show',
        baseAmount: 14_000,
        feeRate: 0,
        feeAmount: 0,
        feeVat: 0,
        paymentFeeRate: 3.3,
        paymentFee: 420,
        paymentFeeVat: 42,
        payoutAmount: 13_538,
        pgFeeActual: null,
        settlementId: settlement.id,
      });
      expect((await selectReservationDetail(tx, made.reservation.id))?.settlementBundled).toBe(
        true,
      );
      // 같은 샵의 다른 예약은 묶이지 않았다
      expect((await selectReservationDetail(tx, other.reservation.id))?.settlementBundled).toBe(
        false,
      );
    });
  });

  it('매물 상세는 매물 내용·샵·이 매물의 예약·이 매물의 운영자 처리 기록(최근 것부터)을 읽고, 없는 매물은 null(11/19 피드백)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const { customerId } = await createTestCustomer(tx);
      const made = await createTestReservation(tx, shop, customerId, '10:00', '11:00', 'confirmed');
      const other = await createTestReservation(
        tx,
        shop,
        customerId,
        '11:00',
        '12:00',
        'confirmed',
      );
      const named = await createTestUser(tx);
      const unnamed = await createTestUser(tx);
      await tx.insert(adminProfiles).values({ userId: named, name: unique('운영자') });
      const at = (hm: string) => new Date(`2026-10-31T${hm}:00+09:00`);
      const action = (
        adminId: string,
        targetType: string,
        targetId: string,
        memo: string,
        createdAt: Date,
      ) => ({ adminId, action: 'slot.force_close', targetType, targetId, memo, createdAt });
      await tx.insert(adminActions).values([
        action(named, 'slot', made.slot.id, '먼저 남긴 기록', at('09:00')),
        action(unnamed, 'slot', made.slot.id, '나중에 남긴 기록', at('10:00')),
        // 다른 매물, 같은 id의 다른 대상 종류는 넣지 않는다
        action(named, 'slot', other.slot.id, '다른 매물', at('11:00')),
        action(named, 'reservation', made.slot.id, '다른 대상 종류', at('12:00')),
      ]);

      const detail = await selectSlotDetail(tx, made.slot.id);
      expect(detail).toMatchObject({
        slotId: made.slot.id,
        shopId: shop.shopId,
        menuName: made.slot.menuName,
        serviceType: made.slot.serviceType,
        startAt: made.slot.startAt,
        endAt: made.slot.endAt,
        durationMinutes: 60,
        listPrice: made.slot.listPrice,
        discountRate: made.slot.discountRate,
        salePrice: made.slot.salePrice,
        status: 'reserved',
        windowId: null,
        relistedFromSlotId: null,
        closedAt: null,
        closeReason: null,
      });
      expect(detail?.reservations).toEqual([
        {
          reservationId: made.reservation.id,
          code: made.reservation.code,
          status: 'confirmed',
          visitResult: null,
          bookedAt: made.reservation.createdAt,
        },
      ]);
      const [named_] = await tx
        .select({ name: adminProfiles.name })
        .from(adminProfiles)
        .where(eq(adminProfiles.userId, named));
      expect(detail?.adminActions).toEqual([
        { action: 'slot.force_close', memo: '나중에 남긴 기록', at: at('10:00'), adminName: null },
        {
          action: 'slot.force_close',
          memo: '먼저 남긴 기록',
          at: at('09:00'),
          adminName: named_.name,
        },
      ]);
      expect(await selectSlotDetail(tx, crypto.randomUUID())).toBeNull();
    });
  });

  it('매물 상세는 목록에서 빼는 매물(결제 없이 비운 시간대 칸)과 재등록 매물도 주소로 읽는다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const [window] = await tx
        .insert(slotWindows)
        .values({
          shopId: shop.shopId,
          startAt: new Date('2026-11-01T13:00:00+09:00'),
          endAt: new Date('2026-11-01T18:00:00+09:00'),
          publishAt: new Date('2026-10-30T10:00:00+09:00'),
          status: 'published',
          createdBy: shop.createdBy,
        })
        .returning({ id: slotWindows.id });
      const closedAt = new Date('2026-10-31T10:10:00+09:00');
      const [released, original] = await tx
        .insert(slots)
        .values([
          testSlot(shop, '13:00', '14:00', {
            windowId: window.id,
            status: 'closed',
            closedAt,
            closeReason: 'hold_released',
          }),
          testSlot(shop, '09:00', '10:00', { status: 'cancelled' }),
        ])
        .returning();
      const [relisted] = await tx
        .insert(slots)
        .values(testSlot(shop, '09:00', '10:00', { relistedFromSlotId: original.id }))
        .returning();

      expect(await selectSlotDetail(tx, released.id)).toMatchObject({
        windowId: window.id,
        status: 'closed',
        closedAt,
        closeReason: 'hold_released',
        reservations: [],
        adminActions: [],
      });
      expect(await selectSlotDetail(tx, relisted.id)).toMatchObject({
        relistedFromSlotId: original.id,
        windowId: null,
      });
    });
  });
});
