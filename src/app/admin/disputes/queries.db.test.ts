// 운영자 이의제기 화면 조회(목록·상세)를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다 (A-104, W19 ②).

import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import { adminProfiles, customers, disputes, shops } from '@/db/schema';

import {
  createManyTestReservations,
  createTestCustomer,
  createTestReservation,
  createTestShop,
  createTestUser,
  type TestShop,
} from '../../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../../tests/db/test-db';
import type { ListSort } from '../list-sort';
import { ADMIN_PAGE_SIZE } from '../lookup';
import type { DisputeSortColumn } from './list-params';
import { selectDisputeDetail, selectDisputes, selectOpenDisputeSummary } from './queries';

const unique = (prefix: string) => `${prefix}${crypto.randomUUID().slice(0, 8)}`;
const at = (day: number, hm: string) => new Date(`2026-11-0${day}T${hm}:00+09:00`);

/** 샵에 이용 완료 예약 하나와 그 이의제기 */
async function addDispute(
  tx: TestTx,
  shop: TestShop,
  start: string,
  end: string,
  values: Partial<typeof disputes.$inferInsert> & { receivedAt: Date },
) {
  const { customerId } = await createTestCustomer(tx);
  const { reservation } = await createTestReservation(
    tx,
    shop,
    customerId,
    start,
    end,
    'completed',
    { visitResult: 'no_show', visitRecordedAt: at(1, '12:00') },
  );
  const [row] = await tx
    .insert(disputes)
    .values({
      reservationId: reservation.id,
      type: 'no_show',
      content: '방문했는데 노쇼로 처리됐어요',
      status: 'open',
      channel: 'app',
      ...values,
    })
    .returning({ id: disputes.id });
  return { disputeId: row.id, reservation, customerId };
}

/** 이의제기 목록의 표 제목마다 오름차순, 내림차순 */
const SORTS = (['received', 'shop', 'handled'] as const).flatMap(
  (column): ListSort<DisputeSortColumn>[] => [
    { column, direction: 'asc' },
    { column, direction: 'desc' },
  ],
);

describeDb('운영자 이의제기 조회 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('확인 중은 받은 시각이 오래된 순, 결론은 기록한 시각이 최근인 순, 전체는 받은 시각이 최근인 순. 예약번호·샵 이름·손님 이름·닉네임으로 찾는다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const shopName = unique('이의샵');
      await tx.update(shops).set({ name: shopName }).where(eq(shops.id, shop.shopId));
      const adminId = await createTestUser(tx);
      const older = await addDispute(tx, shop, '09:00', '10:00', { receivedAt: at(2, '09:00') });
      const newer = await addDispute(tx, shop, '10:00', '11:00', {
        receivedAt: at(2, '15:00'),
        channel: 'kakao',
        registeredBy: adminId,
      });
      const doneEarly = await addDispute(tx, shop, '11:00', '12:00', {
        receivedAt: at(2, '10:00'),
        status: 'resolved',
        outcome: 'no_change',
        handledBy: adminId,
        handledAt: at(3, '09:00'),
      });
      const doneLate = await addDispute(tx, shop, '12:00', '13:00', {
        receivedAt: at(2, '11:00'),
        status: 'resolved',
        outcome: 'no_show_confirmed',
        handledBy: adminId,
        handledAt: at(3, '18:00'),
      });
      const ids = async (filter: 'open' | 'resolved' | 'all', query = shopName) =>
        (await selectDisputes(tx, { filter, query })).rows.map((row) => row.disputeId);

      expect(await ids('open')).toEqual([older.disputeId, newer.disputeId]);
      expect(await ids('resolved')).toEqual([doneLate.disputeId, doneEarly.disputeId]);
      expect(await ids('all')).toEqual([
        newer.disputeId,
        doneLate.disputeId,
        doneEarly.disputeId,
        older.disputeId,
      ]);
      expect(await ids('all', newer.reservation.code)).toEqual([newer.disputeId]);
      expect(await ids('all', unique('없는샵'))).toEqual([]);
      // 띄어 쓴 낱말은 모두 맞아야 한다: 샵 이름과 예약번호 일부(#1075)
      expect(await ids('all', `${shopName} ${newer.reservation.code.slice(-6)}`)).toEqual([
        newer.disputeId,
      ]);
      // 신청한 손님(그 예약의 손님)의 예약자 이름(#375)으로 찾고, 닉네임으로도 찾는다
      const name = unique('이의이름');
      const nickname = unique('이의닉네임');
      await tx
        .update(customers)
        .set({ name, nickname })
        .where(eq(customers.id, doneLate.customerId));
      expect(await ids('all', name)).toEqual([doneLate.disputeId]);
      expect(await ids('all', nickname)).toEqual([doneLate.disputeId]);
      expect(await ids('all', `${shopName} ${name}`)).toEqual([doneLate.disputeId]);
      // 샵 이름의 띄어쓰기는 보지 않는다
      await tx
        .update(shops)
        .set({ name: `띄어 쓴 ${shopName}` })
        .where(eq(shops.name, shopName));
      expect(await ids('open', `띄어쓴${shopName}`)).toEqual([older.disputeId, newer.disputeId]);
      await tx
        .update(shops)
        .set({ name: shopName })
        .where(eq(shops.name, `띄어 쓴 ${shopName}`));
      const [named] = (await selectDisputes(tx, { filter: 'all', query: name })).rows;
      expect(named.customerName).toBe(name);

      const [row] = (await selectDisputes(tx, { filter: 'open', query: shopName })).rows;
      expect(row).toEqual({
        disputeId: older.disputeId,
        receivedAt: at(2, '09:00'),
        channel: 'app',
        type: 'no_show',
        status: 'open',
        outcome: null,
        handledAt: null,
        reservationId: older.reservation.id,
        reservationCode: older.reservation.code,
        shopName,
        customerId: older.customerId,
        customerName: '테스트 고객',
      });
    });
  });

  it('받은 날 기간·종류·지역을 탭·검색어와 섞어 거르면 모두 맞는 것만 준다(#1075)', async () => {
    await withRollback(async (tx) => {
      const prefix = unique('거르기이의');
      const danwon = await createTestShop(tx, { status: 'approved', name: `${prefix} 가` });
      const sangnok = await createTestShop(tx, {
        status: 'approved',
        name: `${prefix} 나`,
        sigungu: '안산시 상록구',
        sigunguCode: '41271',
      });
      const add = async (...args: Parameters<typeof addDispute>) =>
        (await addDispute(...args)).disputeId;
      const ids = {
        a: await add(tx, danwon, '09:00', '10:00', { receivedAt: at(2, '00:00') }),
        b: await add(tx, sangnok, '09:00', '10:00', {
          receivedAt: at(2, '23:59'),
          type: 'refund_exception',
        }),
        c: await add(tx, danwon, '10:00', '11:00', {
          receivedAt: at(3, '00:00'),
          type: 'after_start',
        }),
        d: await add(tx, sangnok, '10:00', '11:00', {
          receivedAt: at(2, '12:00'),
          status: 'resolved',
          outcome: 'no_change',
          handledBy: await createTestUser(tx),
          handledAt: at(3, '09:00'),
        }),
      };
      const read = async (input: Partial<Parameters<typeof selectDisputes>[1]>) => {
        const { rows, total } = await selectDisputes(tx, {
          filter: 'all',
          query: prefix,
          ...input,
        });
        expect(total).toBe(rows.length);
        return rows
          .map((row) => Object.entries(ids).find(([, id]) => id === row.disputeId)?.[0])
          .join('');
      };

      expect(await read({})).toBe('cbda');
      // 받은 날(한국 날짜, 둘 다 포함)
      expect(await read({ from: '2026-11-02', to: '2026-11-02' })).toBe('bda');
      expect(await read({ from: '2026-11-03' })).toBe('c');
      expect(await read({ to: '2026-11-01' })).toBe('');
      expect(await read({ type: 'no_show' })).toBe('da');
      expect(await read({ type: 'after_start' })).toBe('c');
      expect(await read({ region: '41271' })).toBe('bd');
      expect(await read({ region: '41273' })).toBe('ca');
      // 섞으면 모두 맞는 것만
      expect(await read({ filter: 'open', type: 'no_show' })).toBe('a');
      expect(await read({ filter: 'open', region: '41271', to: '2026-11-02' })).toBe('b');
      expect(await read({ type: 'refund_exception', region: '41273' })).toBe('');
      expect(await read({ query: `${prefix} 나`, type: 'no_show' })).toBe('d');
    });
  });

  it('표 제목마다 오름차순과 내림차순으로 고른다. 값이 같으면 최근에 받은 것부터다. 결론 탭은 처음에 최근 결론부터다(#1075)', async () => {
    await withRollback(async (tx) => {
      const prefix = unique('정렬이의');
      // 이름 뒤에 무작위 글자를 붙이지 않는다. 검사용 DB는 한글보다 영문·숫자를 먼저 비교해서 그 글자가 순서를 정한다
      const shopOf = (name: string) =>
        createTestShop(tx, { status: 'approved', name: `${prefix} ${name}` });
      const ga = await shopOf('가');
      const na = await shopOf('나');
      const da = await shopOf('다');
      const adminId = await createTestUser(tx);
      // 먼저 받은 것일수록 번호를 크게 둔다. 값이 같을 때 받은 시각을 보지 않고 번호로만 정하면 순서가 달라진다
      const newIds = Array.from({ length: 4 }, () => crypto.randomUUID()).toSorted();
      const add = async (shop: TestShop, start: number, received: string, handled: string) => {
        const { disputeId } = await addDispute(tx, shop, `${start}:00`, `${start + 1}:00`, {
          id: newIds.pop(),
          receivedAt: at(2, received),
          status: 'resolved',
          outcome: 'no_change',
          handledBy: adminId,
          handledAt: at(3, handled),
        });
        return disputeId;
      };
      // | | 샵 | 받은 시각 | 결론 시각 |
      const ids = {
        a: await add(da, 10, '09:00', '10:00'),
        b: await add(ga, 10, '10:00', '12:00'),
        c: await add(na, 10, '11:00', '10:00'),
        d: await add(ga, 11, '12:00', '11:00'),
      };
      const read = async (
        sort?: ListSort<DisputeSortColumn>,
        filter: 'resolved' | 'all' = 'resolved',
      ) =>
        (await selectDisputes(tx, { filter, query: prefix, sort })).rows
          .map((row) => Object.entries(ids).find(([, id]) => id === row.disputeId)?.[0])
          .join('');

      expect(await read()).toBe('bdca');
      expect(await read(undefined, 'all')).toBe('dcba');
      const orders = [];
      for (const sort of SORTS) {
        orders.push(`${sort.column} ${sort.direction} ${await read(sort)}`);
      }
      expect(orders).toEqual([
        'received asc abcd',
        'received desc dcba',
        'shop asc dbca',
        'shop desc acdb',
        'handled asc cadb',
        'handled desc bdca',
      ]);
    });
  });

  it('20건씩 쪽으로 나눠 끝까지 준다. 받은 시각이 모두 같아도 정렬마다 겹치거나 빠지지 않고, 전체 수는 탭·검색에 맞는 것만 센다(#1010)', async () => {
    await withRollback(async (tx) => {
      const shopName = unique('쪽이의샵');
      const shop = await createTestShop(tx, { status: 'approved', name: shopName });
      const { customerId } = await createTestCustomer(tx);
      const count = 2 * ADMIN_PAGE_SIZE + 1;
      const reserved = await createManyTestReservations(tx, shop, customerId, count);
      const rows = await tx
        .insert(disputes)
        .values(
          reserved.map((row) => ({
            reservationId: row.id,
            type: 'no_show',
            content: '같은 시각',
            status: 'open',
            channel: 'app',
            receivedAt: at(2, '09:00'),
          })),
        )
        .returning({ id: disputes.id });
      // 같은 샵의 결론 난 것과 다른 샵의 확인 중은 세지 않는다
      await addDispute(tx, shop, '11:00', '12:00', {
        receivedAt: at(2, '09:00'),
        status: 'resolved',
        outcome: 'no_change',
        handledBy: await createTestUser(tx),
        handledAt: at(3, '09:00'),
      });
      const other = await createTestShop(tx, { status: 'approved', name: unique('다른샵') });
      await addDispute(tx, other, '11:00', '12:00', { receivedAt: at(2, '09:00') });
      const ids = rows
        .map((row) => row.id)
        .toSorted()
        .toReversed();

      for (const sort of SORTS) {
        const read = (page: number) =>
          selectDisputes(tx, { filter: 'open', query: shopName, sort, page });
        const pages = [await read(1), await read(2), await read(3)];
        expect(pages.map((page) => page.rows.length)).toEqual([
          ADMIN_PAGE_SIZE,
          ADMIN_PAGE_SIZE,
          1,
        ]);
        expect(pages[1]).toMatchObject({ total: count, page: 2, pageCount: 3 });
        expect(
          pages.flatMap((page) => page.rows.map((row) => row.disputeId)),
          `${sort.column} ${sort.direction}`,
        ).toEqual(ids);
        // 없는 쪽을 달라고 하면 마지막 쪽이다(마지막 쪽의 건을 모두 처리한 뒤에도 빈 목록이 아니다)
        expect(await read(99)).toEqual(pages[2]);
      }
    });
  });

  it('상세는 이의제기 내용·결론과 그 예약(상태·방문 결과·처리·시작 시각·메뉴)·샵·신청한 손님·결론 기록한 운영자를 읽고, 없는 이의제기는 null', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved', name: '상세 이의샵' });
      const adminId = await createTestUser(tx);
      await tx.insert(adminProfiles).values({ userId: adminId, name: '결론 운영자' });
      const { disputeId, reservation, customerId } = await addDispute(tx, shop, '09:00', '10:00', {
        receivedAt: at(2, '09:00'),
        status: 'resolved',
        outcome: 'no_show_reversed',
        result: '원장님이 방문을 확인함',
        handledBy: adminId,
        handledAt: at(3, '10:00'),
      });

      expect(await selectDisputeDetail(tx, disputeId)).toMatchObject({
        disputeId,
        receivedAt: at(2, '09:00'),
        channel: 'app',
        type: 'no_show',
        status: 'resolved',
        outcome: 'no_show_reversed',
        handledAt: at(3, '10:00'),
        content: '방문했는데 노쇼로 처리됐어요',
        result: '원장님이 방문을 확인함',
        reservationId: reservation.id,
        reservationCode: reservation.code,
        reservationStatus: 'completed',
        visitResult: 'no_show',
        visitRecordedAt: at(1, '12:00'),
        cancelledAt: null,
        startAt: at(1, '09:00'),
        menuName: '커트',
        shopId: shop.shopId,
        shopName: '상세 이의샵',
        customerId,
        customerName: '테스트 고객',
        // 앱 접수라 등록한 운영자는 없다(#372)
        registeredByName: null,
        handledByName: '결론 운영자',
      });
      expect(await selectDisputeDetail(tx, crypto.randomUUID())).toBeNull();
    });
  });

  it('운영자 첫 화면: 확인 중인 이의제기만 세고, 그중 가장 오래된 접수 시각을 준다', async () => {
    await withRollback(async (tx) => {
      // 다른 테스트의 이의제기가 같은 DB에 있을 수 있어서 건수는 넣기 전과의 차이로 보고,
      // 가장 오래된 접수는 다른 테스트보다 훨씬 이른 시각으로 넣어 본다
      const before = await selectOpenDisputeSummary(tx);
      const shop = await createTestShop(tx, { status: 'approved' });
      const adminId = await createTestUser(tx);
      const oldest = new Date('2001-01-02T09:00:00+09:00');
      await addDispute(tx, shop, '09:00', '10:00', { receivedAt: oldest });
      await addDispute(tx, shop, '10:00', '11:00', {
        receivedAt: new Date('2001-01-03T09:00:00+09:00'),
      });
      // 결론이 난 이의제기는 더 오래됐어도 세지 않는다
      await addDispute(tx, shop, '11:00', '12:00', {
        receivedAt: new Date('2001-01-01T09:00:00+09:00'),
        status: 'resolved',
        outcome: 'no_change',
        handledBy: adminId,
        handledAt: at(3, '09:00'),
      });

      expect(await selectOpenDisputeSummary(tx)).toEqual({
        count: before.count + 2,
        oldestReceivedAt: oldest,
      });
    });
  });
});
