// 정리 작업의 차례(#1023 서-6)를 실제 DB로 확인한다. 쌓인 수는 정리 작업이 읽는 것과 같은 기준으로 세고, 묶음끼리 빠지거나 겹치지 않는다

import { afterAll, expect, it } from 'vitest';

import { type RefundReason, refunds } from '@/db/schema';

import {
  createTestCustomer,
  createTestReservation,
  createTestShop,
} from '../../../tests/db/fixtures';
import { closeTestDb, describeDb, type TestTx, withRollback } from '../../../tests/db/test-db';
import { readStaleOptionRefunds } from './option-refund-store';
import { CANCEL_REFUND_REASONS, readStaleCancels } from './refund-store';
import { countStaleRefunds } from './sweep-turn-store';
import { readStaleVoids } from './void-store';

// 다른 테스트가 넣은 환불과 섞이지 않게 아주 오래된 시각을 쓴다
const STARTED = new Date('2001-01-01T00:00:00.000Z');
const requestedBefore = new Date('2001-01-01T00:05:00.000Z');

/** 진행 중(또는 끝난) 환불이 있는 예약을 하나 만들고 예약 id를 준다 */
async function refunding(
  tx: TestTx,
  reason: RefundReason,
  extra: Partial<typeof refunds.$inferInsert> = {},
): Promise<string> {
  const shop = await createTestShop(tx, { status: 'approved' });
  const customer = await createTestCustomer(tx);
  const { order, reservation } = await createTestReservation(
    tx,
    shop,
    customer.customerId,
    '10:00',
    '11:00',
    'confirmed',
  );
  await tx.insert(refunds).values({
    orderId: order.id,
    reservationId: reservation.id,
    reason,
    status: 'requested',
    penaltyRate: 0,
    refundAmount: 1_000,
    penaltyAmount: 0,
    createdAt: STARTED,
    ...extra,
  });
  return reservation.id;
}

describeDb('정리 작업의 차례 (실제 DB)', () => {
  afterAll(closeTestDb);

  it('고른 사유의 진행 중 환불만 센다. 끝난 것, 기준 시각에 딱 시작한 것, 다른 사유는 세지 않는다', async () => {
    await withRollback(async (tx) => {
      for (const reason of CANCEL_REFUND_REASONS) await refunding(tx, reason);
      await refunding(tx, 'void');
      await refunding(tx, 'option_skipped');
      await refunding(tx, 'customer_cancel', { status: 'done', processedAt: STARTED });
      await refunding(tx, 'customer_cancel', { createdAt: requestedBefore });

      const total = (reasons: readonly RefundReason[]) =>
        countStaleRefunds(tx, { reasons, requestedBefore });
      expect(await total(CANCEL_REFUND_REASONS)).toBe(3);
      expect(await total(['void'])).toBe(1);
      expect(await total(['option_skipped'])).toBe(1);
    });
  });

  it.each([
    { name: '취소', reason: 'customer_cancel' as const, read: readStaleCancels },
    { name: '무효', reason: 'void' as const, read: readStaleVoids },
    { name: '옵션 환불', reason: 'option_skipped' as const, read: readStaleOptionRefunds },
  ])(
    '$name: 같은 시각에 시작한 환불도 묶음끼리 빠지거나 겹치지 않는다',
    async ({ reason, read }) => {
      await withRollback(async (tx) => {
        const ids: string[] = [];
        for (let index = 0; index < 5; index += 1) ids.push(await refunding(tx, reason));
        const page = async (offset?: number) =>
          (await read(tx, { requestedBefore, limit: 2, offset })).map((row) => row.reservationId);

        const pages = [await page(0), await page(2), await page(4)];
        expect(pages.map((rows) => rows.length)).toEqual([2, 2, 1]);
        expect(pages.flat().sort()).toEqual([...ids].sort());
        // 차례를 주지 않으면(운영자 [다시 시도]) 처음부터 본다
        expect(await page()).toEqual(pages[0]);
      });
    },
  );
});
