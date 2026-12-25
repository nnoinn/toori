// 돈 규칙이 한꺼번에 겹친 경우 (#1023 서-15): 쿠폰 + 고른 옵션 + 하지 않은 옵션 빼기 + 취소 + 정산금보다 큰 패널티.
// 규칙 하나하나는 각 함수의 테스트가 본다. 여기서는 결제 → 환불 → 정산 → 다음 정산까지 이어서 계산해도 규칙대로인지 본다.
// 기댓값은 docs/settlement-examples.md 2·3·4장의 계산식대로 손으로 계산했다(결제 수수료 3%, 실제 PG 비용도 3%로 가정).

import { describe, expect, it } from 'vitest';

import { bookingAmountOf, calcPaymentAmount } from '@/server/payments/amount';
import { calcAgreedCancel } from '@/server/refunds/agreed-cancel-rules';
import { calcRefund } from '@/server/refunds/calc-refund';

import { type BatchItemInput, buildShopSettlement } from './batch-rules';
import { calcTuriShare, type OutstandingPenalty } from './calc-settlement';

const START = new Date('2026-11-01T14:00:00+09:00');
const PAYMENT_FEE_RATE = 3;

/** 10% 할인 매물 45,000원 + 옵션 5,000원에 3,000원 쿠폰을 쓴 예약. 예약 금액 50,000원, 카드 결제 47,000원 */
const payment = calcPaymentAmount({ salePrice: 45_000, optionsAmount: 5_000, couponAmount: 3_000 });

const item = (
  orderId: string,
  kind: BatchItemInput['kind'],
  bookingAmount = payment.bookingAmount,
): BatchItemInput => ({
  orderId,
  kind,
  bookingAmount,
  discountRate: 10,
  newCustomer: false,
  couponAmount: payment.couponAmount,
  occurredAt: START,
});

/** 원장님이 방문 처리 때 하지 않은 옵션 5,000원을 뺀 방문 */
const skippedVisit = item(
  'skipped',
  { kind: 'sale' },
  bookingAmountOf({ salePrice: 45_000, optionsAmount: 5_000, skippedOptionsAmount: 5_000 }),
);
const customerCancel = item('cancel', { kind: 'penalty', penaltyRate: 30 });
const agreedCancel = item('agreed', { kind: 'agreed_cancel', penaltyRate: 50 });
const noShow = item('no-show', { kind: 'no_show' });

const settle = (
  items: BatchItemInput[],
  extra: Partial<Parameters<typeof buildShopSettlement>[0]> = {},
) =>
  buildShopSettlement({
    payoutDate: '2026-11-05',
    previousPayoutDate: null,
    items,
    penalties: [],
    paymentFeeRate: PAYMENT_FEE_RATE,
    ...extra,
  });

describe('쿠폰을 쓰고 옵션을 고른 예약', () => {
  it('손님은 예약 금액 50,000원에서 쿠폰을 뺀 47,000원을 내고, 환불은 실제 결제액 기준이다', () => {
    expect(payment).toMatchObject({ bookingAmount: 50_000, couponAmount: 3_000, amount: 47_000 });
    // 30시간 전 취소: 47,000 × 70% = 32,900원 환불, 원장님 기준 금액은 예약 금액 50,000 × 30% = 15,000원
    expect(
      calcRefund({
        paidAmount: payment.amount,
        bookingAmount: payment.bookingAmount,
        startAt: START,
        now: new Date(START.getTime() - 30 * 60 * 60 * 1000),
      }),
    ).toMatchObject({ penaltyRate: 30, refundAmount: 32_900, ownerBaseAmount: 15_000 });
    // 합의 후 취소: 47,000 × 50% = 23,500원 환불, 기준 금액은 50,000 × 50% = 25,000원
    expect(
      calcAgreedCancel({ paidAmount: payment.amount, bookingAmount: payment.bookingAmount }),
    ).toEqual({ refundAmount: 23_500, baseAmount: 25_000 });
  });

  it.each([
    // 기준 45,000 − (1,350 + 135). 카드에 남은 42,000 − PG(1,260 + 126) = 40,614
    {
      target: skippedVisit,
      refund: 5_000,
      base: 45_000,
      payout: 43_515,
      turi: -2_901,
      profit: -2_910,
    },
    // 기준 15,000 − (450 + 45). 카드에 남은 14,100 − PG(423 + 42) = 13,635
    {
      target: customerCancel,
      refund: 32_900,
      base: 15_000,
      payout: 14_505,
      turi: -870,
      profit: -873,
    },
    // 기준 25,000 − (750 + 75). 카드에 남은 23,500 − PG(705 + 70) = 22,725
    {
      target: agreedCancel,
      refund: 23_500,
      base: 25_000,
      payout: 24_175,
      turi: -1_450,
      profit: -1_455,
    },
    // 기준 50,000 − (1,500 + 150). 카드에 남은 47,000 − PG(1,410 + 141) = 45,449
    { target: noShow, refund: 0, base: 50_000, payout: 48_350, turi: -2_901, profit: -2_910 },
  ])(
    '$target.orderId: 원장님 정산은 쿠폰과 상관없이 예약 금액 기준이고, 모자라는 쿠폰 몫은 투리가 부담한다',
    ({ target, refund, base, payout, turi, profit }) => {
      const [line] = settle([target]).items;
      expect(line).toMatchObject({ baseAmount: base, payoutAmount: payout, couponAmount: 3_000 });
      // 쿠폰을 안 쓴 같은 예약과 원장님 몫이 같다
      expect(settle([{ ...target, couponAmount: 0 }]).payoutAmount).toBe(payout);

      const pgFee = ((payment.amount - refund) * PAYMENT_FEE_RATE) / 100;
      const share = calcTuriShare({
        fees: line,
        paidAmount: payment.amount,
        refundAmount: refund,
        pgFee,
        pgFeeVat: Math.floor(pgFee / 10),
      });
      expect(share).toMatchObject({ turiRemaining: turi, turiProfit: profit });
    },
  );

  it('법인 전환 뒤 신규 고객이면 뺀 옵션을 빼고 난 금액과 위약금 기준 금액에 15%(10% + 5%p)를 뗀다', () => {
    const draft = settle(
      [
        { ...skippedVisit, newCustomer: true },
        { ...customerCancel, newCustomer: true },
      ],
      { mode: 'tiered' },
    );
    // 45,000 − (6,750 + 675 + 1,350 + 135) = 36,090 / 15,000 − (2,250 + 225 + 450 + 45) = 12,030
    expect(draft.items.map((line) => line.payoutAmount)).toEqual([36_090, 12_030]);
    expect(draft).toMatchObject({ totalBaseAmount: 60_000, payoutAmount: 48_120 });
  });
});

describe('패널티가 정산금보다 큰 샵', () => {
  /** 원장님 사정 취소 12번: 5,000 × 12 = 60,000원 */
  const penalties: OutstandingPenalty[] = Array.from({ length: 12 }, (_, index) => ({
    penaltyId: `p${index + 1}`,
    amount: 5_000,
    collectedAmount: 0,
    createdAt: new Date(START.getTime() + index * 60_000),
  }));
  /** 이번에 뗀 금액을 더해 다음 정산에 넘길 패널티(DB의 collected_amount와 같은 일) */
  const carryOver = (
    before: readonly OutstandingPenalty[],
    draft: ReturnType<typeof buildShopSettlement>,
  ) =>
    before
      .map((penalty) => ({
        ...penalty,
        collectedAmount:
          penalty.collectedAmount +
          (draft.collections.find((row) => row.penaltyId === penalty.penaltyId)?.amount ?? 0),
      }))
      .filter((penalty) => penalty.collectedAmount < penalty.amount);

  it('이번 주는 0원으로 끝나고, 못 걷은 만큼만 다음 주에 떼며, 그다음 주에는 떼지 않는다', () => {
    // 1주: 43,515 + 14,505 = 58,020원. 패널티 60,000원 중 58,020원을 떼고 1,980원이 남는다
    const first = settle([skippedVisit, customerCancel], { penalties });
    expect(first).toMatchObject({
      payoutBeforePenalty: 58_020,
      penaltyDeducted: 58_020,
      payoutAmount: 0,
      status: 'paid',
    });
    expect(first.collections).toHaveLength(12);
    expect(first.collections.at(-1)).toEqual({
      penaltyId: 'p12',
      amount: 3_020,
      fullyCollected: false,
    });

    // 2주: 24,175원에서 남은 1,980원만 뗀다
    const owed = carryOver(penalties, first);
    expect(owed.map((row) => [row.penaltyId, row.collectedAmount])).toEqual([['p12', 3_020]]);
    const second = settle([agreedCancel], {
      penalties: owed,
      payoutDate: '2026-11-12',
      previousPayoutDate: '2026-11-05',
    });
    expect(second).toMatchObject({
      penaltyDeducted: 1_980,
      payoutAmount: 22_195,
      status: 'pending',
    });
    expect(second.collections).toEqual([{ penaltyId: 'p12', amount: 1_980, fullyCollected: true }]);

    // 3주: 걷을 것이 없어서 48,350원을 모두 받는다
    const left = carryOver(owed, second);
    expect(left).toEqual([]);
    expect(settle([noShow], { penalties: left })).toMatchObject({
      penaltyDeducted: 0,
      payoutAmount: 48_350,
    });
  });
});
