// 파트너로 기록하는 작업과 결제 확정이 같은 샵에서 겹칠 때(X-210, SETTLE-24)를 실제 DB(TEST_DATABASE_URL이 있을 때만)와 연결 여러 개로 확인한다.
// 둘 다 샵 줄을 먼저 잠가서, 늦은 쪽은 앞쪽이 끝나기를 기다렸다가 이미 있는 기록을 본다. 잠그지 않으면 겹치는 기간을 막는 DB 제약에
// 걸려 결제 확정이 통째로 실패한다. 데이터가 저장(커밋)돼 있어야 해서, 따로 둔 DB(connectCommittedDb)에 저장하고 끝에 지운다.

import { eq, inArray, sql } from 'drizzle-orm';
import { authUsers } from 'drizzle-orm/supabase';
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { getDb } from '@/db';
import {
  customers,
  menus,
  orders,
  owners,
  profiles,
  reservations,
  shopFeeGrades,
  shops,
  slots,
} from '@/db/schema';
import { confirmPaidOrder } from '@/server/payments/confirm-store';
import { createPendingOrder, newPaymentId } from '@/server/payments/order-store';
import { lockShopRow } from '@/server/slots/same-time';

import { createTestCustomer, createTestShop, testSlot } from '../../../tests/db/fixtures';
import { type CommittedDb, connectCommittedDb, describeDb } from '../../../tests/db/test-db';
import { grantDuePartners, grantPartnerIfDue } from './partner-store';

const NOW = new Date('2026-11-01T09:00:00+09:00');
const PAID_AT = new Date('2026-11-01T09:03:00+09:00');

describeDb('파트너 기록과 결제 확정이 겹칠 때 (실제 DB, 연결 여러 개)', () => {
  let db: CommittedDb;
  let made: { shopId: string; slotId: string; orderId: string; userIds: string[] };

  beforeEach(async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    db ??= connectCommittedDb({ lock_timeout: 5000 });
    made = await db.transaction(async (tx) => {
      const shop = await createTestShop(tx, {
        status: 'approved',
        name: '[동시 테스트] 파트너 기록 샵',
        location: { lng: 129.0756, lat: 35.1796 },
        sido: '부산',
        sigungu: '동시테스트구',
      });
      const { userId, customerId } = await createTestCustomer(tx);
      const [slot] = await tx
        .insert(slots)
        .values(
          testSlot(shop, '10:00', '11:00', {
            holdCustomerId: customerId,
            holdExpiresAt: new Date(NOW.getTime() + 10 * 60 * 1000),
          }),
        )
        .returning({ id: slots.id });
      const orderId = await createPendingOrder(tx, {
        paymentId: newPaymentId(),
        slotId: slot.id,
        customerId,
        salePrice: 14_000,
        couponAmount: 0,
        amount: 14_000,
        agreedAt: NOW,
      });
      return {
        shopId: shop.shopId,
        slotId: slot.id,
        orderId,
        userIds: [shop.createdBy, userId],
      };
    });
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await db.transaction(async (tx) => {
      await tx.delete(reservations).where(eq(reservations.slotId, made.slotId));
      await tx.delete(orders).where(eq(orders.slotId, made.slotId));
      await tx.delete(slots).where(eq(slots.id, made.slotId));
      await tx.delete(menus).where(eq(menus.shopId, made.shopId));
      // 등급 기록은 샵을 지울 때 같이 지워진다
      await tx.delete(shops).where(eq(shops.id, made.shopId));
      await tx.delete(owners).where(inArray(owners.userId, made.userIds));
      await tx.delete(customers).where(inArray(customers.userId, made.userIds));
      await tx.delete(profiles).where(inArray(profiles.id, made.userIds));
      await tx.delete(authUsers).where(inArray(authUsers.id, made.userIds));
    });
  });

  afterAll(async () => {
    await db?.$client.end();
  });

  /** 어떤 연결이 그 연결(pid)의 잠금을 기다리기 시작할 때까지 기다린다 */
  async function waitUntilBlockedBy(pid: number) {
    for (let tries = 0; tries < 200; tries++) {
      const rows = await db.execute<{ waiting: number }>(
        sql`select count(*)::int as waiting from pg_stat_activity where ${pid}::int = any(pg_blocking_pids(pid))`,
      );
      if (rows[0].waiting > 0) return;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error(`연결 ${pid}를 기다리는 연결이 없어요`);
  }

  /** 먼저 온 쪽이 샵 줄을 잡고 일을 마친 뒤, 늦은 쪽이 기다리기 시작하면 저장한다 */
  async function runOverlapped<T>(
    first: (tx: Parameters<Parameters<CommittedDb['transaction']>[0]>[0]) => Promise<unknown>,
    second: () => Promise<T>,
  ): Promise<T> {
    let waiting!: Promise<T>;
    await db.transaction(async (tx) => {
      const [{ pid }] = await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
      await first(tx);
      waiting = second();
      // 실패를 아래에서 받는다. 그전에 실패해도 처리되지 않은 오류로 남지 않게 한다
      waiting.catch(() => {});
      await waitUntilBlockedBy(pid);
    });
    return waiting;
  }

  const confirm = (tx: Parameters<typeof confirmPaidOrder>[0]) =>
    confirmPaidOrder(tx, {
      orderId: made.orderId,
      pgStatus: 'PAID',
      payMethod: 'PaymentMethodCard',
      paidAt: PAID_AT,
      now: PAID_AT,
    });

  const grades = () =>
    db
      .select({ grade: shopFeeGrades.grade, revokedAt: shopFeeGrades.revokedAt })
      .from(shopFeeGrades)
      .where(eq(shopFeeGrades.shopId, made.shopId));

  const reservedGrades = () =>
    db
      .select({ grade: reservations.feeGrade, rate: reservations.platformFeeRate })
      .from(reservations)
      .where(eq(reservations.slotId, made.slotId));

  it('결제 확정이 먼저 파트너로 기록하는 동안 작업이 돌면, 작업은 기다렸다가 이미 있는 것을 보고 넘어간다', async () => {
    await runOverlapped(
      async (tx) => expect((await confirm(tx)).ok).toBe(true),
      () => grantDuePartners(db as unknown as ReturnType<typeof getDb>, PAID_AT),
    );
    expect(await grades()).toEqual([{ grade: 'partner', revokedAt: null }]);
    expect(await reservedGrades()).toEqual([{ grade: 'partner', rate: 0 }]);
    // 다른 테스트의 샵도 같이 도므로 이 샵이 실패하지 않은 것만 본다
    expect(vi.mocked(console.error).mock.calls.flat()).not.toContain(made.shopId);
  });

  it('작업이 먼저 기록하는 동안 결제가 확정되면, 확정은 기다렸다가 그 기록으로 예약을 남긴다', async () => {
    const result = await runOverlapped(
      async (tx) => {
        await lockShopRow(tx, made.shopId);
        expect(await grantPartnerIfDue(tx, { shopId: made.shopId, now: PAID_AT })).toBe(true);
      },
      () => db.transaction(confirm),
    );
    expect(result.ok).toBe(true);
    expect(await grades()).toEqual([{ grade: 'partner', revokedAt: null }]);
    expect(await reservedGrades()).toEqual([{ grade: 'partner', rate: 0 }]);
  });
});
