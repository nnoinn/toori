// 정산 묶기와 예약 무효(A-108)가 같은 순간에 겹칠 때를 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다(#1023 서-7).
// 연결이 둘 이상이고 데이터가 저장(커밋)돼 있어야 해서, 따로 둔 DB(connectCommittedDb)에 저장하고 끝에 지운다.
// 묶기는 모든 샵을 보므로, 같은 DB를 쓰는 다른 테스트의 예약(2026-11)을 묶지 않게 훨씬 앞선 지급일(2026-01-08 목)을 쓴다.
// 운영자 기록은 지울 수 없어서(#372) 이 테스트의 운영자 한 명과 그 기록만 그 DB에 남는다.

import { eq, inArray } from 'drizzle-orm';
import { authUsers } from 'drizzle-orm/supabase';
import { afterAll, beforeAll, expect, it } from 'vitest';

import type { getDb } from '@/db';
import {
  customers,
  menus,
  orders,
  owners,
  profiles,
  refunds,
  reservations,
  settlementItems,
  settlements,
  shops,
  slots,
} from '@/db/schema';
import { startVoid } from '@/server/refunds/void-store';

import {
  createTestCustomer,
  createTestReservation,
  createTestShop,
  createTestUser,
  type TestShop,
} from '../../../tests/db/fixtures';
import { type CommittedDb, connectCommittedDb, describeDb } from '../../../tests/db/test-db';
import { runSettlementBatch } from './batch';

type Db = ReturnType<typeof getDb>;

const PAYOUT_NOW = new Date('2026-01-08T00:30:00+09:00');
/** 일요일 방문. 영업일 48시간이 지나서 1/8에 묶인다 */
const VISITED_AT = new Date('2026-01-04T15:00:00+09:00');
const ROUNDS = 5;

describeDb('정산 묶기와 무효가 같은 순간에 (실제 DB, 연결 여러 개)', () => {
  let db: CommittedDb;
  const made = { userIds: [] as string[], shopIds: [] as string[], customerId: '', adminId: '' };

  /** 이번 지급일에 묶일 방문 완료 예약 하나가 있는 새 샵 */
  const newSettleable = () =>
    db.transaction(async (tx) => {
      const shop: TestShop = await createTestShop(tx, {
        status: 'approved',
        name: '[동시 테스트] 정산 묶기 샵',
        location: { lng: 126.7052, lat: 37.4563 },
        sido: '인천',
        sigungu: '동시테스트구',
      });
      made.userIds.push(shop.createdBy);
      made.shopIds.push(shop.shopId);
      const { order, reservation } = await createTestReservation(
        tx,
        shop,
        made.customerId,
        '10:00',
        '11:00',
        'completed',
        { visitResult: 'visited', visitRecordedAt: VISITED_AT },
        {
          startAt: new Date('2026-01-04T14:00:00+09:00'),
          endAt: new Date('2026-01-04T15:00:00+09:00'),
        },
      );
      return { shopId: shop.shopId, order, reservation };
    });
  type Settleable = Awaited<ReturnType<typeof newSettleable>>;

  const runBatch = () =>
    runSettlementBatch(db as unknown as Db, { now: PAYOUT_NOW, paymentFeeRate: 3 });
  const voidOf = ({ order, reservation }: Settleable, on: unknown = db) =>
    startVoid(on as Db, {
      reservationId: reservation.id,
      orderId: order.id,
      refundAmount: order.amount,
      adminId: made.adminId,
      ownerRequest: '동시 테스트',
      now: PAYOUT_NOW,
    });
  const bundledOf = async ({ order }: Settleable) =>
    (
      await db
        .select({ id: settlementItems.id })
        .from(settlementItems)
        .where(eq(settlementItems.orderId, order.id))
    ).length;

  beforeAll(async () => {
    db = connectCommittedDb();
    made.adminId = await db.transaction((tx) => createTestUser(tx));
    const customer = await db.transaction((tx) => createTestCustomer(tx));
    made.customerId = customer.customerId;
    made.userIds.push(customer.userId);
  });

  afterAll(async () => {
    if (!db) return;
    await db.transaction(async (tx) => {
      const booked = await tx
        .select({ id: reservations.id, orderId: reservations.orderId })
        .from(reservations)
        .where(eq(reservations.customerId, made.customerId));
      if (booked.length > 0) {
        const orderIds = booked.map((row) => row.orderId);
        await tx.delete(settlementItems).where(inArray(settlementItems.orderId, orderIds));
        await tx.delete(refunds).where(inArray(refunds.orderId, orderIds));
        await tx.delete(reservations).where(
          inArray(
            reservations.id,
            booked.map((row) => row.id),
          ),
        );
        await tx.delete(orders).where(inArray(orders.id, orderIds));
      }
      if (made.shopIds.length > 0) {
        await tx.delete(settlements).where(inArray(settlements.shopId, made.shopIds));
        await tx.delete(slots).where(inArray(slots.shopId, made.shopIds));
        await tx.delete(menus).where(inArray(menus.shopId, made.shopIds));
        await tx.delete(shops).where(inArray(shops.id, made.shopIds));
      }
      await tx.delete(owners).where(inArray(owners.userId, made.userIds));
      await tx.delete(customers).where(eq(customers.id, made.customerId));
      await tx.delete(profiles).where(inArray(profiles.id, made.userIds));
      await tx.delete(authUsers).where(inArray(authUsers.id, made.userIds));
    });
    await db.$client.end();
  });

  it('무효를 저장하는 중(아직 커밋 전)에 묶기가 시작되면 끝나기를 기다렸다가 그 거래를 묶지 않는다', async () => {
    const target = await newSettleable();
    let batch: ReturnType<typeof runBatch> | undefined;
    await db.transaction(async (tx) => {
      expect(await voidOf(target, tx)).toBe('started');
      batch = runBatch();
      // 묶기가 예약 줄에서 기다릴 만큼 둔다. 기다리지 않는 코드라면 이사이 저장까지 끝난다
      await new Promise((resolve) => setTimeout(resolve, 700));
    });
    expect(await batch).toMatchObject({ status: 'done', failed: 0 });
    expect(await bundledOf(target)).toBe(0);
  });

  it('동시에 시작하면 하나만 된다: 무효가 시작됐으면 묶이지 않고, 묶였으면 무효는 SETTLEMENT_BUNDLED로 막힌다', async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const target = await newSettleable();
      const [result, started] = await Promise.all([runBatch(), voidOf(target)]);
      expect(result).toMatchObject({ status: 'done', failed: 0 });
      expect({ started, bundled: await bundledOf(target) }).toEqual(
        started === 'started'
          ? { started: 'started', bundled: 0 }
          : { started: 'SETTLEMENT_BUNDLED', bundled: 1 },
      );
    }
  });
});
