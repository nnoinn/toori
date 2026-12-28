// 운영자 정산 관리 조회(A-105)를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// 정산서 한 장의 합계·거래·뗀 패널티는 원장님 정산서와 같은 함수라 server/settlements/statement-store.db.test.ts가 본다.

import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { disputes, ownerPenalties, settlementItems, settlements, shops } from '@/db/schema';

import {
  createTestCustomer,
  createTestReservation,
  createTestShop,
  type TestShop,
} from '../../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../../tests/db/test-db';
import type { ListSort } from '../list-sort';
import { ADMIN_PAGE_SIZE } from '../lookup';
import type { SettlementSortColumn } from './format';
import {
  countOpenDisputes,
  selectOutstandingPenalties,
  selectSettlementItemExtras,
  selectSettlementOwner,
  selectSettlements,
  selectShopName,
} from './queries';

const unique = (prefix: string) => `${prefix}${crypto.randomUUID().slice(0, 8)}`;
const at = (value: string) => new Date(`${value}+09:00`);

/** 이름이 겹치지 않는 승인된 샵 */
async function namedShop(tx: TestTx, prefix: string, name = unique(prefix)) {
  const shop = await createTestShop(tx, { status: 'approved' });
  await tx.update(shops).set({ name }).where(eq(shops.id, shop.shopId));
  return { ...shop, name };
}

/** 정산 묶음 하나(지급일 periodEnd) */
async function settlement(
  tx: TestTx,
  shop: TestShop,
  periodEnd: string,
  extra: Partial<typeof settlements.$inferInsert> = {},
) {
  const [row] = await tx
    .insert(settlements)
    .values({
      shopId: shop.shopId,
      periodStart: '2026-10-30',
      periodEnd,
      itemCount: 1,
      totalBaseAmount: 14_000,
      totalFeeAmount: 462,
      penaltyDeducted: 0,
      payoutAmount: 13_538,
      status: 'pending',
      ...extra,
    })
    .returning();
  return row;
}

/** 정산 목록의 표 제목마다 오름차순, 내림차순 */
const SORTS = (['payout', 'shop', 'base', 'amount'] as const).flatMap(
  (column): ListSort<SettlementSortColumn>[] => [
    { column, direction: 'asc' },
    { column, direction: 'desc' },
  ],
);

describeDb('운영자 정산 관리 조회 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('정산 목록: 탭(상태)·샵 이름·지급일 기간·지역을 섞어 거르면 모두 맞는 것만 준다(#1075)', async () => {
    await withRollback(async (tx) => {
      const prefix = unique('정산샵');
      const a = await namedShop(tx, `${prefix}A`);
      const b = await namedShop(tx, `${prefix}B`);
      await tx
        .update(shops)
        .set({ sigungu: '안산시 상록구', sigunguCode: '41271' })
        .where(eq(shops.id, b.shopId));
      const ids = {
        a: (await settlement(tx, a, '2026-11-05')).id,
        b: (await settlement(tx, b, '2026-11-12')).id,
        c: (
          await settlement(tx, a, '2026-11-12', {
            status: 'paid',
            paidAt: at('2026-11-12T11:00:00'),
          })
        ).id,
        d: (await settlement(tx, b, '2026-11-19', { status: 'failed' })).id,
      };
      const read = async (input: Partial<Parameters<typeof selectSettlements>[1]>) => {
        const { rows, total } = await selectSettlements(tx, {
          filter: 'all',
          query: prefix,
          sort: { column: 'payout', direction: 'asc' },
          ...input,
        });
        expect(total).toBe(rows.length);
        return rows
          .map((row) => Object.entries(ids).find(([, id]) => id === row.settlementId)?.[0])
          .join('');
      };

      expect(await read({})).toBe('acbd');
      expect(await read({ filter: 'pending' })).toBe('ab');
      expect(await read({ filter: 'paid' })).toBe('c');
      // 지급일 기간(둘 다 포함)
      expect(await read({ from: '2026-11-12', to: '2026-11-12' })).toBe('cb');
      expect(await read({ from: '2026-11-13' })).toBe('d');
      expect(await read({ to: '2026-11-11' })).toBe('a');
      expect(await read({ region: '41271' })).toBe('bd');
      expect(await read({ region: '41273' })).toBe('ac');
      expect(await read({ filter: 'pending', region: '41271' })).toBe('b');
      expect(await read({ region: '41271', to: '2026-11-12' })).toBe('b');
      expect(await read({ filter: 'paid', region: '41271' })).toBe('');

      // 샵 이름의 띄어쓰기는 보지 않는다(#1075)
      const spaced = await namedShop(tx, `띄어 쓴 ${prefix}C`);
      const own = await settlement(tx, spaced, '2026-11-12', {});
      const bySpaced = await selectSettlements(tx, { filter: 'all', query: `띄어쓴${prefix}` });
      expect(bySpaced.rows.map((found) => found.settlementId)).toEqual([own.id]);
      // 이름이 비슷해도 검색어가 다 맞지 않는 샵의 정산은 나오지 않는다. 정렬을 안 주면 그 탭의 처음 정렬이다
      expect(await read({ query: a.name, sort: undefined })).toBe('ca');

      const [row] = (await selectSettlements(tx, { filter: 'paid', query: a.name })).rows;
      expect(row).toEqual({
        settlementId: ids.c,
        shopId: a.shopId,
        shopName: a.name,
        periodStart: '2026-10-30',
        payoutDate: '2026-11-12',
        itemCount: 1,
        baseAmount: 14_000,
        feeAmount: 462,
        penaltyDeducted: 0,
        payoutAmount: 13_538,
        status: 'paid',
        paidAt: at('2026-11-12T11:00:00'),
      });
    });
  });

  it('정산 목록 정렬: 표 제목마다 오름차순과 내림차순으로 고른다. 값이 같으면 최근 지급일, 샵 이름 순서다. 처음에는 지급 전이면 이른 지급일부터, 전체면 최근 지급일부터다(#1075)', async () => {
    await withRollback(async (tx) => {
      const prefix = unique('정렬정산');
      // 이름 뒤에 무작위 글자를 붙이지 않는다. 검사용 DB는 한글보다 영문·숫자를 먼저 비교해서 그 글자가 순서를 정한다
      const shopOf = (name: string) => namedShop(tx, prefix, `${prefix} ${name}`);
      const ga = await shopOf('가');
      const na = await shopOf('나');
      const da = await shopOf('다');
      const add = async (shop: TestShop, date: string, base: number, amount: number) =>
        (await settlement(tx, shop, date, { totalBaseAmount: base, payoutAmount: amount })).id;
      // | | 샵 | 지급일 | 기준 금액 | 실지급액 |
      const ids = {
        a: await add(da, '2026-11-05', 20_000, 10_000),
        b: await add(ga, '2026-11-12', 30_000, 10_000),
        c: await add(na, '2026-11-12', 10_000, 30_000),
        d: await add(ga, '2026-11-19', 20_000, 20_000),
      };
      const read = async (
        sort?: ListSort<SettlementSortColumn>,
        filter: 'pending' | 'all' = 'all',
      ) =>
        (await selectSettlements(tx, { filter, query: prefix, sort })).rows
          .map((row) => Object.entries(ids).find(([, id]) => id === row.settlementId)?.[0])
          .join('');

      expect(await read(undefined, 'pending')).toBe('abcd');
      expect(await read(undefined, 'all')).toBe('dbca');
      const orders = [];
      for (const sort of SORTS) {
        orders.push(`${sort.column} ${sort.direction} ${await read(sort)}`);
      }
      expect(orders).toEqual([
        'payout asc abcd',
        'payout desc dbca',
        'shop asc dbca',
        'shop desc acdb',
        'base asc cdab',
        'base desc bdac',
        'amount asc badc',
        'amount desc cdba',
      ]);
    });
  });

  it('20건씩 쪽으로 나눠 끝까지 준다. 지급일·샵 이름·금액이 모두 같아도 정렬마다 겹치거나 빠지지 않고, 전체 수는 거른 것만 센다(#1010)', async () => {
    await withRollback(async (tx) => {
      const shop = await namedShop(tx, '쪽정산샵');
      const count = 2 * ADMIN_PAGE_SIZE + 1;
      const day = 24 * 60 * 60 * 1000;
      const rows = await tx
        .insert(settlements)
        .values(
          Array.from({ length: count }, (_, i) => ({
            shopId: shop.shopId,
            // 샵·기간이 같은 묶음은 하나뿐이라 시작일만 다르게 한다
            periodStart: new Date(Date.parse('2026-09-01') + i * day).toISOString().slice(0, 10),
            periodEnd: '2026-11-05',
            itemCount: 1,
            totalBaseAmount: 14_000,
            totalFeeAmount: 462,
            penaltyDeducted: 0,
            payoutAmount: 13_538,
            status: 'pending',
          })),
        )
        .returning({ id: settlements.id });
      // 다른 상태, 기간 밖, 다른 샵은 세지 않는다
      await settlement(tx, shop, '2026-11-05', { status: 'failed' });
      await settlement(tx, shop, '2026-11-12');
      await settlement(tx, shop, '2026-11-04');
      await settlement(tx, await namedShop(tx, '다른정산샵'), '2026-11-05');
      const ids = rows.map((row) => row.id).toSorted();

      for (const sort of SORTS) {
        const read = (page: number) =>
          selectSettlements(tx, {
            filter: 'pending',
            sort,
            query: shop.name,
            from: '2026-11-05',
            to: '2026-11-05',
            page,
          });
        const pages = [await read(1), await read(2), await read(3)];
        expect(pages.map((page) => page.rows.length)).toEqual([
          ADMIN_PAGE_SIZE,
          ADMIN_PAGE_SIZE,
          1,
        ]);
        expect(pages[1]).toMatchObject({ total: count, page: 2, pageCount: 3 });
        expect(
          pages.flatMap((page) => page.rows.map((row) => row.settlementId)),
          `${sort.column} ${sort.direction}`,
        ).toEqual(ids);
        expect(await read(99)).toEqual(pages[2]);
      }
    });
  });

  it('미수 패널티: 다 걷지 못한 패널티만 샵별로 건수·남은 금액을 더하고, 오래된 패널티가 있는 샵부터', async () => {
    await withRollback(async (tx) => {
      const older = await namedShop(tx, '미수샵');
      const newer = await namedShop(tx, '미수샵');
      const clean = await namedShop(tx, '미수샵');
      const { customerId } = await createTestCustomer(tx);
      const cancel = (shop: TestShop, hour: number) =>
        createTestReservation(
          tx,
          shop,
          customerId,
          `${String(hour).padStart(2, '0')}:00`,
          `${String(hour + 1).padStart(2, '0')}:00`,
          'cancelled',
          { cancelActor: 'owner_fault', cancelledAt: at('2026-10-31T09:00:00') },
        );
      const penalty = async (
        shop: TestShop,
        hour: number,
        values: Partial<typeof ownerPenalties.$inferInsert>,
      ) => {
        const made = await cancel(shop, hour);
        await tx.insert(ownerPenalties).values({
          shopId: shop.shopId,
          reservationId: made.reservation.id,
          amount: 5_000,
          ...values,
        });
      };
      await penalty(older, 9, { createdAt: at('2026-10-20T10:00:00'), collectedAmount: 2_000 });
      await penalty(older, 10, { createdAt: at('2026-10-25T10:00:00') });
      await penalty(newer, 9, { createdAt: at('2026-10-28T10:00:00') });
      // 다 걷은 패널티는 미수가 아니다
      await penalty(clean, 9, {
        createdAt: at('2026-10-01T10:00:00'),
        collectedAmount: 5_000,
        fullyCollectedAt: at('2026-10-08T10:00:00'),
      });

      const rows = (await selectOutstandingPenalties(tx)).filter((row) =>
        [older.shopId, newer.shopId, clean.shopId].includes(row.shopId),
      );
      expect(rows).toEqual([
        {
          shopId: older.shopId,
          shopName: older.name,
          count: 2,
          remaining: 8_000,
          oldestAt: at('2026-10-20T10:00:00'),
        },
        {
          shopId: newer.shopId,
          shopName: newer.name,
          count: 1,
          remaining: 5_000,
          oldestAt: at('2026-10-28T10:00:00'),
        },
      ]);
    });
  });

  it('확인 중 이의제기 수는 결론이 난 것을 세지 않는다', async () => {
    await withRollback(async (tx) => {
      const before = await countOpenDisputes(tx);
      const shop = await createTestShop(tx, { status: 'approved' });
      const { customerId } = await createTestCustomer(tx);
      const visited = (hour: number) =>
        createTestReservation(
          tx,
          shop,
          customerId,
          `${String(hour).padStart(2, '0')}:00`,
          `${String(hour + 1).padStart(2, '0')}:00`,
          'completed',
          { visitResult: 'visited', visitRecordedAt: at('2026-11-01T12:00:00') },
        );
      const open = await visited(9);
      const resolved = await visited(10);
      await tx.insert(disputes).values([
        {
          reservationId: open.reservation.id,
          type: 'after_start',
          content: '테스트 이의제기',
          status: 'open',
          channel: 'app',
          receivedAt: at('2026-11-02T10:00:00'),
        },
        {
          reservationId: resolved.reservation.id,
          type: 'after_start',
          content: '테스트 이의제기',
          status: 'resolved',
          channel: 'app',
          receivedAt: at('2026-11-02T10:00:00'),
          outcome: 'no_change',
        },
      ]);
      expect(await countOpenDisputes(tx)).toBe(before + 1);
    });
  });

  it('정산서 한 장의 샵·지급일과 거래마다 운영자 칸(쿠폰·실제 PG 수수료)을 읽고, 없는 정산이면 null', async () => {
    await withRollback(async (tx) => {
      const shop = await namedShop(tx, '상세샵');
      const { customerId } = await createTestCustomer(tx);
      const row = await settlement(tx, shop, '2026-11-12');
      const withCoupon = await createTestReservation(
        tx,
        shop,
        customerId,
        '09:00',
        '10:00',
        'completed',
        {
          visitResult: 'visited',
          visitRecordedAt: at('2026-11-01T10:00:00'),
        },
      );
      const withPgFee = await createTestReservation(
        tx,
        shop,
        customerId,
        '10:00',
        '11:00',
        'completed',
        {
          visitResult: 'visited',
          visitRecordedAt: at('2026-11-01T11:00:00'),
        },
      );
      const fees = {
        shopId: shop.shopId,
        kind: 'sale',
        baseAmount: 14_000,
        feeRate: 0,
        feeAmount: 0,
        feeVat: 0,
        paymentFeeRate: 3.0,
        paymentFee: 420,
        paymentFeeVat: 42,
        payoutAmount: 13_538,
        settlementId: row.id,
      };
      await tx.insert(settlementItems).values([
        { ...fees, orderId: withCoupon.order.id, couponAmount: 3_000 },
        { ...fees, orderId: withPgFee.order.id, pgFeeActual: 308 },
      ]);

      expect(await selectSettlementOwner(tx, row.id)).toEqual({
        shopId: shop.shopId,
        shopName: shop.name,
        payoutDate: '2026-11-12',
      });
      expect(await selectSettlementOwner(tx, crypto.randomUUID())).toBeNull();
      expect(await selectShopName(tx, shop.shopId)).toEqual({
        shopId: shop.shopId,
        shopName: shop.name,
      });
      expect(await selectShopName(tx, crypto.randomUUID())).toBeNull();

      const extras = await selectSettlementItemExtras(tx, row.id);
      expect(extras.get(withCoupon.reservation.id)).toEqual({
        couponAmount: 3_000,
        pgFeeActual: null,
      });
      expect(extras.get(withPgFee.reservation.id)).toEqual({ couponAmount: 0, pgFeeActual: 308 });
      expect(extras.size).toBe(2);
    });
  });
});
