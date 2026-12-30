// 운영자 확인으로 넘어온 옵션 환불 신청의 목록·건수 조회를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다 (S-111 ③ 4번, #825).

import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import {
  customers,
  optionRefundRequestItems,
  optionRefundRequests,
  orders,
  shops,
} from '@/db/schema';

import {
  createManyTestReservations,
  createTestCustomer,
  createTestOptionRefundRequest,
  createTestReservation,
  createTestShop,
  type TestShop,
} from '../../../../../tests/db/fixtures';
import {
  closeTestDb,
  describeDb,
  type TestTx,
  withRollback,
} from '../../../../../tests/db/test-db';
import type { ListSort } from '../../list-sort';
import { ADMIN_PAGE_SIZE } from '../../lookup';
import type { OptionRefundSortColumn } from './format';
import { countOptionRefundReviews, selectOptionRefundReviews } from './queries';

const DAY = 24 * 60 * 60 * 1000;
/** 다른 테스트의 신청보다 훨씬 이른 시각이라, 같은 DB에 다른 신청이 있어도 목록 맨 앞에 온다 */
const at = (day: number, hm: string) => new Date(`2001-01-0${day}T${hm}:00+09:00`);
/** 조회하는 시각 */
const NOW = at(5, '10:00');

const OPTIONS = [
  { id: 'opt-long', name: '기장 추가', amount: 5_000 },
  { id: 'opt-clinic', name: '클리닉', amount: 10_000 },
  { id: 'opt-parts', name: '파츠', amount: 3_000 },
];

/** 방문 완료로 처리된 예약 하나와 그 옵션 환불 신청(기장 추가) */
async function addRequest(
  tx: TestTx,
  shop: TestShop,
  hour: number,
  input: Parameters<typeof createTestOptionRefundRequest>[2],
) {
  const { customerId } = await createTestCustomer(tx);
  const hm = (value: number) => `${String(value).padStart(2, '0')}:00`;
  const { reservation, order } = await createTestReservation(
    tx,
    shop,
    customerId,
    hm(hour),
    hm(hour + 1),
    'completed',
    { visitResult: 'visited', visitRecordedAt: at(1, '12:00') },
  );
  await tx
    .update(orders)
    .set({ extraOptions: OPTIONS, optionsAmount: 18_000, amount: order.salePrice + 18_000 })
    .where(eq(orders.id, order.id));
  const requestId = await createTestOptionRefundRequest(tx, reservation.id, input);
  return { requestId, reservation, customerId };
}

/** 신청 목록의 표 제목마다 오름차순, 내림차순 */
const SORTS = (['since', 'shop'] as const).flatMap((column): ListSort<OptionRefundSortColumn>[] => [
  { column, direction: 'asc' },
  { column, direction: 'desc' },
]);

describeDb('운영자 옵션 환불 신청 조회 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('운영자 확인과 답 기한이 지난 신청만 넘어온 지 오래된 순서로, 신청한 옵션만 주문 순서로 준다. 건수도 같은 신청을 센다', async () => {
    await withRollback(async (tx) => {
      const before = await countOptionRefundReviews(tx, NOW);
      const shop = await createTestShop(tx, { status: 'approved' });
      await tx.update(shops).set({ name: '옵션환불샵' }).where(eq(shops.id, shop.shopId));

      // 넘기는 작업 전이지만 답 기한(1/4 10:00)이 지났다
      const overdue = await addRequest(tx, shop, 9, { requestedAt: at(3, '10:00') });
      // 1/3 10:00에 신청했지만 노쇼 처리로 먼저(1/3 11:00) 넘어왔다
      const noShow = await addRequest(tx, shop, 10, {
        requestedAt: at(3, '10:00'),
        status: 'admin_review',
      });
      await tx
        .update(optionRefundRequests)
        .set({ escalatedAt: at(3, '11:00') })
        .where(eq(optionRefundRequests.id, noShow.requestId));
      await tx
        .insert(optionRefundRequestItems)
        .values({ requestId: noShow.requestId, optionId: 'opt-parts' });
      await tx.update(customers).set({ name: '김하늘' }).where(eq(customers.id, noShow.customerId));
      // 답 기한이 바로 지금인 신청도 넘어온 것이다
      const dueNow = await addRequest(tx, shop, 11, {
        requestedAt: new Date(NOW.getTime() - DAY),
      });
      // 아직 원장님이 답할 시간이 남았거나, 답했거나, 닫힌 신청은 나오지 않는다
      const others = [
        await addRequest(tx, shop, 12, { requestedAt: new Date(NOW.getTime() - DAY + 1000) }),
        await addRequest(tx, shop, 13, {
          requestedAt: at(1, '13:00'),
          answered: { at: at(1, '14:00'), result: 'rejected' },
        }),
        await addRequest(tx, shop, 14, { requestedAt: at(1, '13:00'), status: 'closed' }),
      ].map((made) => made.requestId);

      const { rows } = await selectOptionRefundReviews(tx, NOW);
      const mine = new Set([overdue, noShow, dueNow].map((made) => made.requestId));
      expect(rows.filter((row) => mine.has(row.requestId)).map((row) => row.requestId)).toEqual([
        noShow.requestId,
        overdue.requestId,
        dueNow.requestId,
      ]);
      expect(rows.some((row) => others.includes(row.requestId))).toBe(false);
      expect(rows.find((row) => row.requestId === noShow.requestId)).toEqual({
        requestId: noShow.requestId,
        requestedAt: at(3, '10:00'),
        answerDueAt: at(4, '10:00'),
        escalatedAt: at(3, '11:00'),
        reservationId: noShow.reservation.id,
        reservationCode: noShow.reservation.code,
        shopName: '옵션환불샵',
        customerName: '김하늘',
        optionNames: ['기장 추가', '파츠'],
      });
      expect(rows.find((row) => row.requestId === overdue.requestId)).toMatchObject({
        escalatedAt: null,
        optionNames: ['기장 추가'],
      });

      // 다른 테스트의 신청이 같은 DB에 있을 수 있어서 건수는 넣기 전과의 차이로 본다
      expect(await countOptionRefundReviews(tx, NOW)).toEqual({
        count: before.count + 3,
        oldestAt: at(3, '11:00'),
      });
    });
  });

  it('예약번호·샵·손님으로 찾는다. 띄어쓰기를 보지 않고, 낱말은 모두 맞아야 하며, 아직 넘어오지 않은 신청은 찾아도 나오지 않는다(#1075)', async () => {
    await withRollback(async (tx) => {
      const key = crypto.randomUUID().slice(0, 8);
      const shop = await createTestShop(tx, { status: 'approved' });
      await tx
        .update(shops)
        .set({ name: `환불 찾기 ${key}` })
        .where(eq(shops.id, shop.shopId));
      const overdue = { requestedAt: at(3, '10:00') };
      const sky = await addRequest(tx, shop, 9, overdue);
      const sea = await addRequest(tx, shop, 10, overdue);
      const waiting = await addRequest(tx, shop, 11, { requestedAt: at(5, '09:00') });
      for (const [made, name, nickname] of [
        [sky, '김하늘', '구름'],
        [sea, '박바다', '파도 타기'],
        [waiting, '김하늘', '구름'],
      ] as const) {
        await tx.update(customers).set({ name, nickname }).where(eq(customers.id, made.customerId));
      }

      const find = async (query: string) => {
        const { rows, total } = await selectOptionRefundReviews(tx, NOW, { query });
        expect(total).toBe(rows.length);
        return rows.map((row) => row.requestId).toSorted();
      };
      expect(await find(`환불찾기${key}`)).toEqual([sky.requestId, sea.requestId].toSorted());
      expect(await find(`${key} 하늘`)).toEqual([sky.requestId]);
      expect(await find(`${key} 파도타기`)).toEqual([sea.requestId]);
      const { code } = sea.reservation;
      expect(await find(`${code.slice(0, 4)}-${code.slice(4, 8)}-${code.slice(8)}`)).toEqual([
        sea.requestId,
      ]);
      expect(await find(`${key} 없는말`)).toEqual([]);
    });
  });

  it('넘어온 날과 지역으로 거르고, 넘어온 시각과 샵 이름으로 정렬한다. 값이 같으면 넘어온 지 오래된 것부터다(#1075)', async () => {
    await withRollback(async (tx) => {
      const prefix = `환불 거르기 ${crypto.randomUUID().slice(0, 8)}`;
      const shopOf = (name: string, region: Partial<typeof shops.$inferInsert> = {}) =>
        createTestShop(tx, { status: 'approved', name: `${prefix} ${name}`, ...region });
      const ga = await shopOf('가');
      const na = await shopOf('나', { sigungu: '안산시 상록구', sigunguCode: '41271' });
      const da = await shopOf('다');
      const add = async (...args: Parameters<typeof addRequest>) =>
        (await addRequest(...args)).requestId;
      // 같은 샵의 두 신청은 번호가 큰 것(a)이 먼저 넘어오게 한다. 샵이 같을 때 번호로만 정하면 순서가 달라진다
      const [later, earlier] = [
        await add(tx, na, 9, { requestedAt: at(2, '00:00') }),
        await add(tx, na, 10, { requestedAt: at(2, '00:00') }),
      ].toSorted();
      await tx
        .update(optionRefundRequests)
        .set({ requestedAt: at(3, '00:00'), answerDueAt: at(4, '00:00') })
        .where(eq(optionRefundRequests.id, later));
      // | | 샵 | 넘어온 시각(신청하고 24시간 뒤) |
      const ids = {
        a: earlier, // 나, 1/3 00:00
        b: await add(tx, ga, 9, { requestedAt: at(2, '23:59') }),
        c: later, // 나, 1/4 00:00
        d: await add(tx, da, 9, { requestedAt: at(3, '10:00'), status: 'admin_review' }),
      };
      // d는 노쇼 처리로 답 기한(1/4 10:00)보다 먼저 넘어왔다. 넘어온 시각으로 본다
      await tx
        .update(optionRefundRequests)
        .set({ escalatedAt: at(3, '11:00') })
        .where(eq(optionRefundRequests.id, ids.d));
      const read = async (input: Parameters<typeof selectOptionRefundReviews>[2] = {}) => {
        const { rows, total } = await selectOptionRefundReviews(tx, NOW, {
          query: prefix,
          ...input,
        });
        expect(total).toBe(rows.length);
        return rows
          .map((row) => Object.entries(ids).find(([, id]) => id === row.requestId)?.[0])
          .join('');
      };

      expect(await read()).toBe('adbc');
      // 넘어온 날(한국 날짜, 둘 다 포함)
      expect(await read({ from: '2001-01-03', to: '2001-01-03' })).toBe('adb');
      expect(await read({ from: '2001-01-04' })).toBe('c');
      expect(await read({ to: '2001-01-02' })).toBe('');
      expect(await read({ region: '41271' })).toBe('ac');
      expect(await read({ region: '41273' })).toBe('db');
      expect(await read({ region: '41271', to: '2001-01-03' })).toBe('a');

      const orders = [];
      for (const sort of SORTS) {
        orders.push(`${sort.column} ${sort.direction} ${await read({ sort })}`);
      }
      expect(orders).toEqual([
        'since asc adbc',
        'since desc cbda',
        'shop asc bacd',
        'shop desc dacb',
      ]);
    });
  });

  it('20건씩 쪽으로 나눠 끝까지 준다. 넘어온 시각이 모두 같아도 겹치거나 빠지지 않는다(#1010)', async () => {
    await withRollback(async (tx) => {
      const before = await countOptionRefundReviews(tx, NOW);
      const name = `환불 쪽 ${crypto.randomUUID().slice(0, 8)}`;
      const shop = await createTestShop(tx, { status: 'approved', name });
      const { customerId } = await createTestCustomer(tx);
      const count = 2 * ADMIN_PAGE_SIZE + 1;
      const reserved = await createManyTestReservations(tx, shop, customerId, count);
      const rows = await tx
        .insert(optionRefundRequests)
        .values(
          reserved.map((row) => ({
            reservationId: row.id,
            requestedAt: at(1, '09:00'),
            answerDueAt: at(2, '09:00'),
          })),
        )
        .returning({ id: optionRefundRequests.id });

      const pages = [];
      for (const page of [1, 2, 3]) pages.push(await selectOptionRefundReviews(tx, NOW, { page }));
      expect(pages.map((page) => page.page)).toEqual([1, 2, 3]);
      expect(pages[0].rows).toHaveLength(ADMIN_PAGE_SIZE);
      expect(pages[1].rows).toHaveLength(ADMIN_PAGE_SIZE);
      expect(pages[0].total).toBe(before.count + count);
      // 다른 테스트의 신청은 더 늦게 넘어와서 내 신청 뒤에 온다
      expect(
        pages.flatMap((page) => page.rows.map((row) => row.requestId)).slice(0, count),
      ).toEqual(rows.map((row) => row.id).toSorted());
      const last = await selectOptionRefundReviews(tx, NOW, { page: 9999 });
      expect(last.page).toBe(last.pageCount);
      expect(last.rows.length).toBeGreaterThan(0);

      // 정렬을 골라도 같다. 전체 수는 찾은 것만 센다
      for (const sort of SORTS) {
        const found = [];
        for (const page of [1, 2, 3]) {
          const result = await selectOptionRefundReviews(tx, NOW, { query: name, sort, page });
          expect(result).toMatchObject({ total: count, page, pageCount: 3 });
          found.push(...result.rows.map((row) => row.requestId));
        }
        expect(found, `${sort.column} ${sort.direction}`).toEqual(
          rows.map((row) => row.id).toSorted(),
        );
      }
    });
  });
});
