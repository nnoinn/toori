// 목요일 정산 묶기 (X-206, #353, W20 ③). 서버에서만 부른다. 예약 작업(/api/cron/settlement-batch)이 매일 새벽 부르고,
// 오늘이 지급일(매주 목요일, 공휴일이면 다음 영업일)일 때 묶는다. 지급일 새벽 작업이 통째로 실패했을 때를 위해
// 지급일 다음 날(SETTLEMENT_CATCH_UP_DAYS) 새벽에도 그 지급일 기준(그날 0시)으로 아직 묶지 않은 샵을 묶는다(따라잡기, #394 리뷰 3번).
//
// 1. 기준 시각 = 지급일 0시(한국 시간). 아직 정산 줄이 없는 끝난 거래 중 정산할 종류이고(settlementKindOf),
//    이의제기 접수 기한이 기준 시각까지 지났고 확인 중 이의제기와 운영자 정산 보류(#373 ②)가 없는 것(isReadyToSettle)을 고른다
// 2. 샵마다 한 트랜잭션으로 정산 묶음·정산 줄·패널티 뗀 기록을 저장한다(batch-rules.ts buildShopSettlement).
//    먼저 샵 줄과 예약 줄을 잠그고 후보를 다시 읽어서, 처음 읽은 뒤에 시작된 무효·운영자 보류·이의제기는 빼고 바뀐 금액으로 묶는다
//    (보류를 거는 함수는 같은 샵 줄을, 무효·방문 정정·이의제기는 같은 예약 줄을 잠근다, #1023 서-7).
//    한 샵이 실패해도 다른 샵은 계속하고, 실패한 샵은 다음 날 새벽에 한 번 더, 그때도 실패하면 다음 지급일에 묶인다
//    샵 id 순서로 묶다가 시간이 다 되면(hasTime) 멈추고, 남은 샵 수와 마지막으로 본 샵을 돌려준다.
//    5분마다 도는 리마인드 작업이 그 샵 다음부터 같은 기준 시각으로 이어서 묶는다(SETTLE-22, #1023 서-20)
// 3. 결제 수수료율(PAYMENT_FEE_RATE)이 정해지기 전(PG 계약 전)에는 정산 금액을 확정할 수 없어서 묶지 않는다(#134, #353)
//
// 다시 불러도 같다: 같은 지급일에 이미 묶은 샵은 건너뛰고, 같은 거래·같은 기간은 DB unique가 두 번 저장되지 않게 막는다.
// 지급 요청은 하지 않는다(운영자가 A-105에서 확인한 뒤 요청한다. PG 지급대행 계약 전에는 잠가 둔다)

import 'server-only';

import type { getDb } from '@/db';
import { violatedConstraint } from '@/lib/db-error';
import type { PlatformFeeMode } from '@/server/policy';

import {
  buildShopSettlement,
  kstDateStart,
  payoutDateOn,
  payoutDateToBatch,
  type ShopSettlementDraft,
} from './batch-rules';
import {
  type BatchCandidate,
  hasSettlementOn,
  insertShopSettlement,
  lockReservationsForBatch,
  lockShopForBatch,
  readBatchCandidates,
  readOutstandingPenalties,
  readPreviousPayoutDate,
} from './batch-store';
import { isReadyToSettle, type SettleKind, settlementKindOf } from './settle-rules';

type Db = ReturnType<typeof getDb>;

export type SettlementBatchResult =
  | { status: 'not_payout_day' }
  | { status: 'payment_fee_rate_missing'; payoutDate: string }
  | {
      status: 'done';
      payoutDate: string;
      /** 지난 지급일을 따라잡은 실행(지급일 다음 날 새벽). 그날 이미 묶인 거래는 정산 줄이 있어서 후보에 없다 */
      catchUp: boolean;
      /** 이번에 묶은 샵 수와 거래 수 */
      shops: number;
      items: number;
      /** 패널티를 떼고 0원이라 지급 요청 없이 끝난 샵 수 */
      zeroPayouts: number;
      /** 이 지급일에 이미 묶여 있어 건너뛴 샵 수 */
      skipped: number;
      /** 운영자 정산 보류(#373 ②)만 아니면 이번에 묶였을 거래 수(넘긴 샵의 것도 센다). 풀리면 돌아오는 지급일에 묶인다 */
      held: number;
      /** 저장하다 실패한 샵 수(다음 날 새벽에 한 번 더 묶고, 그때도 실패하면 다음 지급일에 묶인다) */
      failed: number;
      /** 시간이 다 돼서 다음 차례로 넘긴 샵 수 */
      left: number;
      /** 마지막으로 본 샵. 다음 차례가 이 샵 다음부터 이어서 묶는다. 한 곳도 보지 못했으면 null */
      lastShopId: string | null;
    };

type ReadyItem = { candidate: BatchCandidate; kind: SettleKind; occurredAt: Date };

/** 샵 하나의 묶기 결과: 이미 묶임 / 그사이 모두 빠져서 묶을 것이 없음 / 저장함(held는 그사이 걸린 운영자 보류로 뺀 거래 수) */
type ShopOutcome =
  | { kind: 'already' }
  | { kind: 'empty'; held: number }
  | { kind: 'saved'; draft: ShopSettlementDraft; held: number };

/** 후보 중 이번 지급일에 묶을 거래와, 운영자 정산 보류만 아니면 묶였을 거래 수(예약 작업 기록에 남는다) */
function pickReady(
  candidates: readonly BatchCandidate[],
  cutoff: Date,
): { ready: ReadyItem[]; held: number } {
  const ready: ReadyItem[] = [];
  let held = 0;
  for (const candidate of candidates) {
    const kind = settlementKindOf(candidate);
    if (!kind) continue;
    const holds = { hasOpenDispute: candidate.hasOpenDispute, cutoff };
    if (!isReadyToSettle(candidate, { ...holds, hasAdminHold: candidate.hasAdminHold })) {
      if (candidate.hasAdminHold && isReadyToSettle(candidate, { ...holds, hasAdminHold: false })) {
        held += 1;
      }
      continue;
    }
    const occurredAt =
      candidate.status === 'completed' ? candidate.visitRecordedAt : candidate.cancelledAt;
    if (occurredAt) ready.push({ candidate, kind, occurredAt });
  }
  return { ready, held };
}

/**
 * 오늘이 지급일이면 그날, 지급일 다음 날이면 그 지급일(따라잡기)로 묶을 거래를 샵별로 묶어 저장한다.
 * after를 주면 그 샵 다음부터 묶고, hasTime이 false가 되면 다음 샵을 시작하지 않는다
 */
export async function runSettlementBatch(
  db: Db,
  input: {
    now: Date;
    paymentFeeRate: number | null;
    mode?: PlatformFeeMode;
    after?: string | null;
    hasTime?: () => boolean;
  },
): Promise<SettlementBatchResult> {
  const payoutDate = payoutDateToBatch(input.now);
  if (!payoutDate) return { status: 'not_payout_day' };
  const { paymentFeeRate, after = null, hasTime = () => true } = input;
  if (paymentFeeRate === null) return { status: 'payment_fee_rate_missing', payoutDate };

  const cutoff = kstDateStart(payoutDate);
  const first = pickReady(await readBatchCandidates(db, { cutoff, afterShopId: after }), cutoff);
  const byShop = new Map<string, string[]>();
  for (const { candidate } of first.ready) {
    byShop.set(candidate.shopId, [
      ...(byShop.get(candidate.shopId) ?? []),
      candidate.reservationId,
    ]);
  }

  const result = { shops: 0, items: 0, zeroPayouts: 0, skipped: 0, held: first.held, failed: 0 };
  let left = byShop.size;
  let lastShopId = after;
  for (const [shopId, reservationIds] of byShop) {
    if (!hasTime()) break;
    left -= 1;
    lastShopId = shopId;
    try {
      const outcome = await db.transaction(async (tx): Promise<ShopOutcome> => {
        await lockShopForBatch(tx, shopId);
        if (await hasSettlementOn(tx, { shopId, payoutDate })) return { kind: 'already' };
        // 처음 읽은 뒤에 시작된 무효·보류·이의제기와 바뀐 금액을 보려고 잠근 뒤 다시 읽는다
        await lockReservationsForBatch(tx, reservationIds);
        const { ready, held } = pickReady(
          await readBatchCandidates(tx, { cutoff, reservationIds }),
          cutoff,
        );
        if (ready.length === 0) return { kind: 'empty', held };
        const draft = buildShopSettlement({
          payoutDate,
          previousPayoutDate: await readPreviousPayoutDate(tx, shopId),
          items: ready.map(({ candidate, kind, occurredAt }) => ({
            orderId: candidate.orderId,
            kind,
            bookingAmount: candidate.bookingAmount,
            discountRate: candidate.discountRate,
            newCustomer: candidate.newCustomer,
            couponAmount: candidate.couponAmount,
            occurredAt,
          })),
          penalties: await readOutstandingPenalties(tx, shopId),
          paymentFeeRate,
          mode: input.mode,
        });
        await insertShopSettlement(tx, { shopId, draft, now: input.now });
        return { kind: 'saved', draft, held };
      });
      if (outcome.kind === 'already') {
        result.skipped += 1;
        continue;
      }
      result.held += outcome.held;
      if (outcome.kind === 'empty') continue;
      result.shops += 1;
      result.items += outcome.draft.itemCount;
      if (outcome.draft.status === 'paid') result.zeroPayouts += 1;
    } catch (error) {
      // 같은 때 다른 묶기가 먼저 저장했다(같은 기간·같은 거래). 다시 묶지 않는다
      const constraint = violatedConstraint(error);
      if (
        constraint === 'settlements_shop_period_unique' ||
        constraint === 'settlement_items_order_id_unique'
      ) {
        result.skipped += 1;
        continue;
      }
      result.failed += 1;
      console.error(
        '[settlements] 정산 묶기 실패:',
        shopId,
        error instanceof Error ? error.name : 'unknown',
      );
    }
  }
  const catchUp = payoutDateOn(input.now) === null;
  return { status: 'done', payoutDate, catchUp, ...result, left, lastShopId };
}
