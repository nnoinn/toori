// 3-B 남은 표(X-305 홀딩 기록, X-209 신규 고객 표시, A-113 정가 변경 기록)와 S-111 ② 고른 옵션(마이그레이션 0033, #720·#659)을
// 실제 DB(TEST_DATABASE_URL이 있을 때만)로 확인한다.
// - 홀딩 기록: 끝난 때와 이유는 같이 채우고(결제·그만둠만), 끝 시각 > 시작 시각
// - 정가 변경 기록: 메뉴 정가가 바뀔 때만 트리거가 한 줄 남기고(처음 만들 때·다른 칸만 고칠 때·같은 값이면 남기지 않음), 두 값은 0보다 크고 다르다
// - 주문의 고른 옵션: 빈 목록·0이 기본, 배열이고 10줄까지, 금액 0 이상
// - 예약의 신규 고객 표시는 비어 있는 것이 기본. 뺀 옵션은 방문일 때만, id와 금액은 같이 비거나 같이 차고 금액 0 이상
// - 환불 사유에 option_skipped가 있고 예약 하나에 하나만
// 고른 옵션 id가 매물 옵션인지, 겹치지 않는지, 금액이 맞는지는 결제 시작·방문 처리 함수가 본다(DB가 보지 않는다)

import { randomUUID } from 'node:crypto';

import { DrizzleQueryError, eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';

import {
  type ExtraOption,
  menuPriceChanges,
  menus,
  orders,
  refunds,
  reservations,
  slotHoldLogs,
  slots,
} from '@/db/schema';

import {
  createTestCustomer,
  createTestReservation,
  createTestShop,
  testSlot,
} from '../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../tests/db/test-db';

const STARTED_AT = new Date('2026-11-01T09:00:00+09:00');
const EXPIRES_AT = new Date('2026-11-01T09:10:00+09:00');

/** savepoint 안에서 돌려 실패한 DB 오류를 돌려준다. 성공하면 undefined */
async function failure(tx: TestTx, run: (t: TestTx) => Promise<unknown>): Promise<unknown> {
  try {
    await tx.transaction(async (t) => {
      await run(t);
    });
  } catch (error) {
    return error instanceof DrizzleQueryError ? error.cause : error;
  }
  return undefined;
}

const checkFailure = (constraint: string) => ({ code: '23514', constraint_name: constraint });

const option = (id: string, amount = 5000): ExtraOption => ({ id, name: `옵션 ${id}`, amount });

/** 예약 한 벌을 만들고 매물·주문·예약을 돌려준다 */
async function makeReservation(tx: TestTx) {
  const shop = await createTestShop(tx, { status: 'approved' });
  const { customerId } = await createTestCustomer(tx);
  return {
    shop,
    customerId,
    ...(await createTestReservation(tx, shop, customerId, '10:00', '11:00', 'completed')),
  };
}

describeDb('홀딩 기록·정가 변경 기록·고른 옵션 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('홀딩 기록은 끝나지 않은 줄이 기본이고, 결제·그만둠으로 끝난 줄을 남긴다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const [slot] = await tx
        .insert(slots)
        .values(testSlot(shop, '10:00', '11:00'))
        .returning();
      const [open] = await tx
        .insert(slotHoldLogs)
        .values({ slotId: slot.id, startedAt: STARTED_AT, expiresAt: EXPIRES_AT })
        .returning();
      expect(open).toMatchObject({
        slotId: slot.id,
        windowId: null,
        endedAt: null,
        endReason: null,
      });
      for (const endReason of ['paid', 'released'] as const) {
        const [ended] = await tx
          .insert(slotHoldLogs)
          .values({
            slotId: slot.id,
            startedAt: STARTED_AT,
            expiresAt: EXPIRES_AT,
            endedAt: new Date('2026-11-01T09:05:00+09:00'),
            endReason,
          })
          .returning();
        expect(ended.endReason).toBe(endReason);
      }
    });
  });

  it('홀딩이 끝난 이유는 결제(paid)·그만둠(released)만이다(시간 끝은 줄을 고치지 않고 계산)', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const [slot] = await tx
        .insert(slots)
        .values(testSlot(shop, '10:00', '11:00'))
        .returning();
      expect(
        await failure(tx, (t) =>
          t.insert(slotHoldLogs).values({
            slotId: slot.id,
            startedAt: STARTED_AT,
            expiresAt: EXPIRES_AT,
            endedAt: EXPIRES_AT,
            endReason: 'expired',
          }),
        ),
      ).toMatchObject(checkFailure('slot_hold_logs_end_reason_check'));
    });
  });

  it('홀딩이 끝난 때와 이유는 같이 채우고 같이 비운다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const [slot] = await tx
        .insert(slots)
        .values(testSlot(shop, '10:00', '11:00'))
        .returning();
      const base = { slotId: slot.id, startedAt: STARTED_AT, expiresAt: EXPIRES_AT };
      expect(
        await failure(tx, (t) => t.insert(slotHoldLogs).values({ ...base, endedAt: EXPIRES_AT })),
      ).toMatchObject(checkFailure('slot_hold_logs_ended_check'));
      expect(
        await failure(tx, (t) => t.insert(slotHoldLogs).values({ ...base, endReason: 'paid' })),
      ).toMatchObject(checkFailure('slot_hold_logs_ended_check'));
    });
  });

  it('홀딩 끝 시각은 시작 시각보다 늦다', async () => {
    await withRollback(async (tx) => {
      const shop = await createTestShop(tx, { status: 'approved' });
      const [slot] = await tx
        .insert(slots)
        .values(testSlot(shop, '10:00', '11:00'))
        .returning();
      expect(
        await failure(tx, (t) =>
          t
            .insert(slotHoldLogs)
            .values({ slotId: slot.id, startedAt: STARTED_AT, expiresAt: STARTED_AT }),
        ),
      ).toMatchObject(checkFailure('slot_hold_logs_expires_check'));
    });
  });

  it('홀딩 기록은 실제 매물을 가리킨다', async () => {
    await withRollback(async (tx) => {
      expect(
        await failure(tx, (t) =>
          t
            .insert(slotHoldLogs)
            .values({ slotId: randomUUID(), startedAt: STARTED_AT, expiresAt: EXPIRES_AT }),
        ),
      ).toMatchObject({ code: '23503', constraint_name: 'slot_hold_logs_slot_id_slots_id_fk' });
    });
  });

  it('메뉴 정가가 바뀌면 트리거가 바꾸기 전·뒤 정가를 한 줄 남긴다(A-113)', async () => {
    await withRollback(async (tx) => {
      const { menuId } = await createTestShop(tx);
      await tx.update(menus).set({ listPrice: 25000 }).where(eq(menus.id, menuId));
      await tx.update(menus).set({ listPrice: 22000 }).where(eq(menus.id, menuId));
      const rows = await tx
        .select()
        .from(menuPriceChanges)
        .where(eq(menuPriceChanges.menuId, menuId))
        .orderBy(menuPriceChanges.listPrice);
      expect(rows.map((row) => [row.previousListPrice, row.listPrice])).toEqual([
        [25000, 22000],
        [20000, 25000],
      ]);
    });
  });

  it('메뉴를 처음 만들거나, 다른 칸만 고치거나, 같은 정가로 저장하면 정가 변경 기록을 남기지 않는다', async () => {
    await withRollback(async (tx) => {
      // 만들 때(createTestShop이 커트 20,000원 메뉴를 넣는다)
      const { menuId } = await createTestShop(tx);
      await tx
        .update(menus)
        .set({ name: '커트(바꿈)', durationMinutes: 90 })
        .where(eq(menus.id, menuId));
      // 메뉴 저장은 정가가 그대로여도 같은 값으로 고친다
      await tx.update(menus).set({ listPrice: 20000 }).where(eq(menus.id, menuId));
      const rows = await tx
        .select()
        .from(menuPriceChanges)
        .where(eq(menuPriceChanges.menuId, menuId));
      expect(rows).toEqual([]);
    });
  });

  it('정가 변경 기록의 두 값은 0보다 크고 서로 다르다', async () => {
    await withRollback(async (tx) => {
      const { menuId } = await createTestShop(tx);
      for (const [previousListPrice, listPrice] of [
        [20000, 20000],
        [0, 20000],
        [20000, 0],
      ]) {
        expect(
          await failure(tx, (t) =>
            t.insert(menuPriceChanges).values({ menuId, previousListPrice, listPrice }),
          ),
        ).toMatchObject(checkFailure('menu_price_changes_price_check'));
      }
    });
  });

  it('주문의 고른 옵션은 빈 목록·0이 기본이고, 고른 줄과 금액 합을 그대로 남긴다(S-111 ②)', async () => {
    await withRollback(async (tx) => {
      const { order, slot, customerId } = await makeReservation(tx);
      expect(order).toMatchObject({ extraOptions: [], optionsAmount: 0 });
      const picked = [option('long', 10000), { ...option('clinic', 15000), group: '케어' }];
      const [withOptions] = await tx
        .insert(orders)
        .values({
          paymentId: `test_${randomUUID()}`,
          slotId: slot.id,
          customerId,
          salePrice: slot.salePrice,
          extraOptions: picked,
          optionsAmount: 25000,
          amount: slot.salePrice + 25000,
          refundPolicyVersion: 'test',
          refundPolicyAgreedAt: STARTED_AT,
          status: 'pending',
        })
        .returning();
      expect(withOptions).toMatchObject({ extraOptions: picked, optionsAmount: 25000 });
    });
  });

  it('주문의 고른 옵션은 배열이고 10줄까지다', async () => {
    await withRollback(async (tx) => {
      const { slot, customerId } = await makeReservation(tx);
      const orderValues = (extraOptions: unknown) => ({
        paymentId: `test_${randomUUID()}`,
        slotId: slot.id,
        customerId,
        salePrice: slot.salePrice,
        extraOptions: extraOptions as ExtraOption[],
        amount: slot.salePrice,
        refundPolicyVersion: 'test',
        refundPolicyAgreedAt: STARTED_AT,
        status: 'pending',
      });
      // 10줄은 된다
      const ten = Array.from({ length: 10 }, (_, i) => option(`o${i}`));
      await tx.insert(orders).values(orderValues(ten));
      for (const bad of [option('one'), [...ten, option('o10')]]) {
        expect(await failure(tx, (t) => t.insert(orders).values(orderValues(bad)))).toMatchObject(
          checkFailure('orders_extra_options_check'),
        );
      }
    });
  });

  it('주문의 옵션 금액은 0 이상이다', async () => {
    await withRollback(async (tx) => {
      const { slot, customerId } = await makeReservation(tx);
      expect(
        await failure(tx, (t) =>
          t.insert(orders).values({
            paymentId: `test_${randomUUID()}`,
            slotId: slot.id,
            customerId,
            salePrice: slot.salePrice,
            optionsAmount: -1,
            amount: slot.salePrice,
            refundPolicyVersion: 'test',
            refundPolicyAgreedAt: STARTED_AT,
            status: 'pending',
          }),
        ),
      ).toMatchObject(checkFailure('orders_options_amount_check'));
    });
  });

  it('예약의 신규 고객 표시는 비어 있는 것이 기본이고(가산하지 않음), 뺀 옵션은 빈 목록·0이 기본이다(X-209·S-111 ②)', async () => {
    await withRollback(async (tx) => {
      const { reservation } = await makeReservation(tx);
      expect(reservation).toMatchObject({
        newCustomer: null,
        skippedOptionIds: [],
        skippedOptionsAmount: 0,
      });
      const [changed] = await tx
        .update(reservations)
        .set({
          newCustomer: true,
          visitResult: 'visited',
          skippedOptionIds: ['long', 'clinic'],
          skippedOptionsAmount: 25000,
        })
        .where(eq(reservations.id, reservation.id))
        .returning();
      expect(changed).toMatchObject({
        newCustomer: true,
        skippedOptionIds: ['long', 'clinic'],
        skippedOptionsAmount: 25000,
      });
    });
  });

  it('뺀 옵션 id와 금액은 같이 비거나 같이 찬다', async () => {
    await withRollback(async (tx) => {
      const { reservation } = await makeReservation(tx);
      const update = (values: Partial<typeof reservations.$inferInsert>) => (t: TestTx) =>
        t
          .update(reservations)
          .set({ visitResult: 'visited', ...values })
          .where(eq(reservations.id, reservation.id));
      expect(
        await failure(tx, update({ skippedOptionIds: ['long'], skippedOptionsAmount: 0 })),
      ).toMatchObject(checkFailure('reservations_skipped_options_check'));
      expect(
        await failure(tx, update({ skippedOptionIds: [], skippedOptionsAmount: 5000 })),
      ).toMatchObject(checkFailure('reservations_skipped_options_check'));
    });
  });

  it('뺀 옵션 금액은 0 이상이다', async () => {
    await withRollback(async (tx) => {
      const { reservation } = await makeReservation(tx);
      expect(
        await failure(tx, (t) =>
          t
            .update(reservations)
            .set({ visitResult: 'visited', skippedOptionIds: ['long'], skippedOptionsAmount: -1 })
            .where(eq(reservations.id, reservation.id)),
        ),
      ).toMatchObject(checkFailure('reservations_skipped_options_amount_check'));
    });
  });

  it('옵션은 방문으로 처리할 때만 뺀다(노쇼·방문 처리 전에는 막는다)', async () => {
    await withRollback(async (tx) => {
      const { reservation } = await makeReservation(tx);
      for (const visitResult of ['no_show', null]) {
        expect(
          await failure(tx, (t) =>
            t
              .update(reservations)
              .set({ visitResult, skippedOptionIds: ['long'], skippedOptionsAmount: 5000 })
              .where(eq(reservations.id, reservation.id)),
          ),
        ).toMatchObject(checkFailure('reservations_skipped_options_visited_check'));
      }
    });
  });

  it('환불 사유에 하지 않은 옵션(option_skipped)이 있고, 예약 하나에 하나만이다', async () => {
    await withRollback(async (tx) => {
      const { reservation, order } = await makeReservation(tx);
      const refund = {
        orderId: order.id,
        reservationId: reservation.id,
        reason: 'option_skipped',
        status: 'done',
        penaltyRate: 0,
        refundAmount: 5000,
        penaltyAmount: 0,
        processedAt: EXPIRES_AT,
      } satisfies typeof refunds.$inferInsert;
      await tx.insert(refunds).values(refund);
      expect(await failure(tx, (t) => t.insert(refunds).values(refund))).toMatchObject({
        code: '23505',
        constraint_name: 'refunds_option_skipped_unique',
      });
      // 비슷한 이름은 막는다
      expect(
        await failure(tx, (t) => t.insert(refunds).values({ ...refund, reason: 'option_skip' })),
      ).toMatchObject(checkFailure('refunds_reason_check'));
    });
  });
});
