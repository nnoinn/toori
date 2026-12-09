// 정산 계산 (X-205, 연결 #10, #15 W8). docs/settlement-examples.md 3장(오픈 기간)·4장(법인 전환 뒤) 표 숫자를 기댓값으로 그대로 쓴다.
// 문서 가정(결제 수수료 3.0%, 실제 PG 수수료 카드 결제액의 3.0% + VAT)은 PG 계약 전 임시 숫자라 테스트에만 넣는다.

import { describe, expect, it } from 'vitest';

import { bookingAmountOf } from '@/server/payments/amount';

import {
  allocatePenalties,
  calcSettlementFees,
  calcTuriShare,
  settlementBaseAmount,
} from './calc-settlement';

const PAYMENT_FEE_RATE = 3.0;

/** 문서 가정: 실제 PG 수수료 = 카드에 남은 돈의 3.0%, 그 VAT 10%(원 미만 버림) */
function pgFeeOf(cardAmount: number) {
  const pgFee = Math.floor((cardAmount * 3) / 100);
  return { pgFee, pgFeeVat: Math.floor(pgFee / 10) };
}

type Row = {
  name: string;
  mode: 'launch' | 'tiered';
  discountRate: number;
  /** 예약 금액(판매가 + 고른 옵션 − 뺀 옵션). 옵션이 없으면 판매가 */
  bookingAmount: number;
  paidAmount: number;
  refundAmount: number;
  penaltyRate?: number;
  /** 위약금 비율이 있는 줄의 종류. 비우면 고객 취소(penalty) */
  kind?: 'penalty' | 'agreed_cancel';
  /** 문서 표의 숫자 */
  expected: {
    pgHeld: number;
    feeAmount: number;
    feeVat: number;
    paymentFee: number;
    paymentFeeVat: number;
    payoutAmount: number;
    turiRemaining: number;
    turiProfit: number;
  };
};

const sale = (
  mode: Row['mode'],
  discountRate: number,
  coupon: number,
  expected: Row['expected'],
): Row => {
  const salePrice = discountRate === 10 ? 45_000 : 25_000;
  return {
    name: `${mode === 'launch' ? '3장' : '4장'} ${discountRate}% 할인, 쿠폰 ${coupon}원`,
    mode,
    discountRate,
    bookingAmount: salePrice,
    paidAmount: salePrice - coupon,
    refundAmount: 0,
    expected,
  };
};

const cancel = (
  mode: Row['mode'],
  coupon: number,
  refundAmount: number,
  expected: Row['expected'],
): Row => ({
  name: `${mode === 'launch' ? '3장' : '4장'} 30시간 전 취소(위약금 30%, 10% 할인), 쿠폰 ${coupon}원`,
  mode,
  discountRate: 10,
  bookingAmount: 45_000,
  paidAmount: 45_000 - coupon,
  refundAmount,
  penaltyRate: 30,
  expected,
});

/** 3장 합의 후 취소 표: 손님 환불 = 카드 결제액 × 50%, 원장님 기준 금액 = 예약 금액 × 50% */
const agreed = (coupon: number, refundAmount: number, expected: Row['expected']): Row => ({
  name: `3장 합의 후 취소(손님 50% 환불, 10% 할인), 쿠폰 ${coupon}원`,
  mode: 'launch',
  discountRate: 10,
  bookingAmount: 45_000,
  paidAmount: 45_000 - coupon,
  refundAmount,
  penaltyRate: 50,
  kind: 'agreed_cancel',
  expected,
});

const ROWS: Row[] = [
  // 3장 오픈 기간(플랫폼 수수료 0%)
  sale('launch', 10, 0, {
    pgHeld: 43_515,
    feeAmount: 0,
    feeVat: 0,
    paymentFee: 1_350,
    paymentFeeVat: 135,
    payoutAmount: 43_515,
    turiRemaining: 0,
    turiProfit: 0,
  }),
  sale('launch', 10, 3_000, {
    pgHeld: 40_614,
    feeAmount: 0,
    feeVat: 0,
    paymentFee: 1_350,
    paymentFeeVat: 135,
    payoutAmount: 43_515,
    turiRemaining: -2_901,
    turiProfit: -2_910,
  }),
  sale('launch', 50, 0, {
    pgHeld: 24_175,
    feeAmount: 0,
    feeVat: 0,
    paymentFee: 750,
    paymentFeeVat: 75,
    payoutAmount: 24_175,
    turiRemaining: 0,
    turiProfit: 0,
  }),
  sale('launch', 50, 3_000, {
    pgHeld: 21_274,
    feeAmount: 0,
    feeVat: 0,
    paymentFee: 750,
    paymentFeeVat: 75,
    payoutAmount: 24_175,
    turiRemaining: -2_901,
    turiProfit: -2_910,
  }),
  cancel('launch', 0, 31_500, {
    pgHeld: 13_055,
    feeAmount: 0,
    feeVat: 0,
    paymentFee: 405,
    paymentFeeVat: 40,
    payoutAmount: 13_055,
    turiRemaining: 0,
    turiProfit: 0,
  }),
  cancel('launch', 3_000, 29_400, {
    pgHeld: 12_185,
    feeAmount: 0,
    feeVat: 0,
    paymentFee: 405,
    paymentFeeVat: 40,
    payoutAmount: 13_055,
    turiRemaining: -870,
    turiProfit: -873,
  }),
  agreed(0, 22_500, {
    pgHeld: 21_758,
    feeAmount: 0,
    feeVat: 0,
    paymentFee: 675,
    paymentFeeVat: 67,
    payoutAmount: 21_758,
    turiRemaining: 0,
    turiProfit: 0,
  }),
  agreed(3_000, 21_000, {
    pgHeld: 20_307,
    feeAmount: 0,
    feeVat: 0,
    paymentFee: 675,
    paymentFeeVat: 67,
    payoutAmount: 21_758,
    turiRemaining: -1_451,
    turiProfit: -1_455,
  }),
  // 4장 법인 전환 뒤(할인율별 플랫폼 수수료)
  sale('tiered', 10, 0, {
    pgHeld: 43_515,
    feeAmount: 4_500,
    feeVat: 450,
    paymentFee: 1_350,
    paymentFeeVat: 135,
    payoutAmount: 38_565,
    turiRemaining: 4_950,
    turiProfit: 4_500,
  }),
  sale('tiered', 10, 3_000, {
    pgHeld: 40_614,
    feeAmount: 4_500,
    feeVat: 450,
    paymentFee: 1_350,
    paymentFeeVat: 135,
    payoutAmount: 38_565,
    turiRemaining: 2_049,
    turiProfit: 1_590,
  }),
  sale('tiered', 50, 0, {
    pgHeld: 24_175,
    feeAmount: 1_500,
    feeVat: 150,
    paymentFee: 750,
    paymentFeeVat: 75,
    payoutAmount: 22_525,
    turiRemaining: 1_650,
    turiProfit: 1_500,
  }),
  sale('tiered', 50, 3_000, {
    pgHeld: 21_274,
    feeAmount: 1_500,
    feeVat: 150,
    paymentFee: 750,
    paymentFeeVat: 75,
    payoutAmount: 22_525,
    turiRemaining: -1_251,
    turiProfit: -1_410,
  }),
  cancel('tiered', 0, 31_500, {
    pgHeld: 13_055,
    feeAmount: 1_350,
    feeVat: 135,
    paymentFee: 405,
    paymentFeeVat: 40,
    payoutAmount: 11_570,
    turiRemaining: 1_485,
    turiProfit: 1_350,
  }),
  cancel('tiered', 3_000, 29_400, {
    pgHeld: 12_185,
    feeAmount: 1_350,
    feeVat: 135,
    paymentFee: 405,
    paymentFeeVat: 40,
    payoutAmount: 11_570,
    turiRemaining: 615,
    turiProfit: 477,
  }),
];

/** 표 한 줄을 계산해 문서 표의 칸과 같은 모양으로 */
function examine(row: Row) {
  const baseAmount = settlementBaseAmount(
    row.penaltyRate === undefined
      ? { kind: 'sale', bookingAmount: row.bookingAmount }
      : {
          kind: row.kind ?? 'penalty',
          bookingAmount: row.bookingAmount,
          penaltyRate: row.penaltyRate,
        },
  );
  const fees = calcSettlementFees({
    baseAmount,
    discountRate: row.discountRate,
    paymentFeeRate: PAYMENT_FEE_RATE,
    mode: row.mode,
  });
  const share = calcTuriShare({
    fees,
    paidAmount: row.paidAmount,
    refundAmount: row.refundAmount,
    ...pgFeeOf(row.paidAmount - row.refundAmount),
  });
  return {
    pgHeld: share.pgHeld,
    feeAmount: fees.feeAmount,
    feeVat: fees.feeVat,
    paymentFee: fees.paymentFee,
    paymentFeeVat: fees.paymentFeeVat,
    payoutAmount: fees.payoutAmount,
    turiRemaining: share.turiRemaining,
    turiProfit: share.turiProfit,
  };
}

describe('settlement-examples.md 표 숫자', () => {
  it.each(ROWS)('$name', (row) => {
    expect(examine(row)).toEqual(row.expected);
  });

  it('원장님 정산은 쿠폰과 상관없이 같다(예약 금액 기준)', () => {
    for (const mode of ['launch', 'tiered'] as const) {
      const [withoutCoupon, withCoupon] = ROWS.filter(
        (row) => row.mode === mode && row.discountRate === 10 && row.penaltyRate === undefined,
      );
      expect(withCoupon.expected.payoutAmount).toBe(withoutCoupon.expected.payoutAmount);
    }
  });
});

/** 3장 '옵션을 고른 예약' 표: 10% 할인 매물(판매가 45,000원) + 할인 없는 옵션 5,000원 = 예약 금액 50,000원 */
const OPTION_ROWS: Row[] = [
  {
    name: '방문, 쿠폰 없음',
    mode: 'launch',
    discountRate: 10,
    bookingAmount: bookingAmountOf({ salePrice: 45_000, optionsAmount: 5_000 }),
    paidAmount: 50_000,
    refundAmount: 0,
    expected: {
      pgHeld: 48_350,
      feeAmount: 0,
      feeVat: 0,
      paymentFee: 1_500,
      paymentFeeVat: 150,
      payoutAmount: 48_350,
      turiRemaining: 0,
      turiProfit: 0,
    },
  },
  {
    name: '방문, 쿠폰 3,000원',
    mode: 'launch',
    discountRate: 10,
    bookingAmount: bookingAmountOf({ salePrice: 45_000, optionsAmount: 5_000 }),
    paidAmount: 47_000,
    refundAmount: 0,
    expected: {
      pgHeld: 45_449,
      feeAmount: 0,
      feeVat: 0,
      paymentFee: 1_500,
      paymentFeeVat: 150,
      payoutAmount: 48_350,
      turiRemaining: -2_901,
      turiProfit: -2_910,
    },
  },
  {
    name: '30시간 전 취소(위약금 30%), 쿠폰 없음',
    mode: 'launch',
    discountRate: 10,
    bookingAmount: bookingAmountOf({ salePrice: 45_000, optionsAmount: 5_000 }),
    paidAmount: 50_000,
    refundAmount: 35_000,
    penaltyRate: 30,
    expected: {
      pgHeld: 14_505,
      feeAmount: 0,
      feeVat: 0,
      paymentFee: 450,
      paymentFeeVat: 45,
      payoutAmount: 14_505,
      turiRemaining: 0,
      turiProfit: 0,
    },
  },
  {
    name: '하지 않은 옵션을 뺀 방문, 쿠폰 없음(뺀 옵션 5,000원은 손님에게 돌려준다)',
    mode: 'launch',
    discountRate: 10,
    bookingAmount: bookingAmountOf({
      salePrice: 45_000,
      optionsAmount: 5_000,
      skippedOptionsAmount: 5_000,
    }),
    paidAmount: 50_000,
    refundAmount: 5_000,
    expected: {
      pgHeld: 43_515,
      feeAmount: 0,
      feeVat: 0,
      paymentFee: 1_350,
      paymentFeeVat: 135,
      payoutAmount: 43_515,
      turiRemaining: 0,
      turiProfit: 0,
    },
  },
];

describe('settlement-examples.md 3장 옵션을 고른 예약 표 (S-111)', () => {
  it.each(OPTION_ROWS)('$name', (row) => {
    expect(examine(row)).toEqual(row.expected);
  });

  it('하지 않은 옵션을 모두 빼면 옵션이 없던 예약(3장 첫 표 10% 할인, 쿠폰 없음)과 원장님 정산이 같다', () => {
    const plain = ROWS.find((row) => row.name === '3장 10% 할인, 쿠폰 0원');
    expect(plain?.expected.payoutAmount).toBe(OPTION_ROWS[3].expected.payoutAmount);
  });

  it('법인 전환 뒤(4장)에는 옵션 금액에도 같은 비율로 플랫폼 수수료를 뗀다(50,000원 × 10% = 5,000원 + VAT 500원)', () => {
    expect(
      calcSettlementFees({
        baseAmount: settlementBaseAmount({ kind: 'sale', bookingAmount: 50_000 }),
        discountRate: 10,
        paymentFeeRate: PAYMENT_FEE_RATE,
        mode: 'tiered',
      }),
    ).toMatchObject({ feeRate: 10, feeAmount: 5_000, feeVat: 500 });
  });

  it('합의 후 취소의 기준 금액은 예약 금액 × 50%(옵션 포함 50,000원 → 25,000원)', () => {
    expect(
      settlementBaseAmount({ kind: 'agreed_cancel', bookingAmount: 50_000, penaltyRate: 50 }),
    ).toBe(25_000);
  });
});

describe('settlementBaseAmount: 기준 금액', () => {
  it('이용 완료·노쇼는 예약 금액(옵션이 없으면 판매가)', () => {
    expect(settlementBaseAmount({ kind: 'sale', bookingAmount: 23_450 })).toBe(23_450);
    expect(settlementBaseAmount({ kind: 'no_show', bookingAmount: 23_450 })).toBe(23_450);
  });

  it('고객 취소는 예약 금액 × 위약금 비율, 원 미만 버림(환불 계산의 원장님 기준 금액과 같다)', () => {
    expect(settlementBaseAmount({ kind: 'penalty', bookingAmount: 45_000, penaltyRate: 30 })).toBe(
      13_500,
    );
    expect(settlementBaseAmount({ kind: 'penalty', bookingAmount: 23_457, penaltyRate: 30 })).toBe(
      7_037,
    );
    expect(settlementBaseAmount({ kind: 'penalty', bookingAmount: 23_450, penaltyRate: 100 })).toBe(
      23_450,
    );
  });

  it('합의 후 취소는 예약 금액 × 50%(예약 금액 전액이 아니다, 정산 예시 3장 45,000원 → 22,500원)', () => {
    expect(
      settlementBaseAmount({ kind: 'agreed_cancel', bookingAmount: 45_000, penaltyRate: 50 }),
    ).toBe(22_500);
    expect(
      settlementBaseAmount({ kind: 'agreed_cancel', bookingAmount: 23_457, penaltyRate: 50 }),
    ).toBe(11_728);
  });

  it('위약금 비율은 0~100(정수)이다: 0이면 기준 금액 0원, 100이면 예약 금액 전부', () => {
    expect(settlementBaseAmount({ kind: 'penalty', bookingAmount: 45_000, penaltyRate: 0 })).toBe(
      0,
    );
    expect(settlementBaseAmount({ kind: 'penalty', bookingAmount: 45_000, penaltyRate: 100 })).toBe(
      45_000,
    );
  });

  it.each([
    ['예약 금액이 소수', { kind: 'sale', bookingAmount: 100.5 }],
    ['예약 금액 0', { kind: 'sale', bookingAmount: 0 }],
    ['위약금 비율 없음', { kind: 'penalty', bookingAmount: 10_000 }],
    ['위약금 비율 100 초과', { kind: 'penalty', bookingAmount: 10_000, penaltyRate: 101 }],
    ['위약금 비율이 음수', { kind: 'penalty', bookingAmount: 10_000, penaltyRate: -1 }],
    ['예약 금액이 음수', { kind: 'sale', bookingAmount: -45_000 }],
    ['합의 후 취소에 비율 없음', { kind: 'agreed_cancel', bookingAmount: 10_000 }],
  ] as const)('%s → 에러', (_, input) => {
    expect(() => settlementBaseAmount(input as never)).toThrow(RangeError);
  });
});

describe('calcSettlementFees: 수수료·정산액', () => {
  it('노쇼는 이용 완료와 같은 계산(예약 금액 기준, 위약금 100%)', () => {
    const base = settlementBaseAmount({ kind: 'no_show', bookingAmount: 45_000 });
    expect(
      calcSettlementFees({ baseAmount: base, discountRate: 10, paymentFeeRate: 3, mode: 'launch' })
        .payoutAmount,
    ).toBe(43_515);
  });

  it('결과 칸은 settlement_items와 같은 이름이고 적용한 비율도 남긴다', () => {
    expect(
      calcSettlementFees({
        baseAmount: 45_000,
        discountRate: 10,
        paymentFeeRate: 3,
        mode: 'tiered',
      }),
    ).toEqual({
      baseAmount: 45_000,
      feeRate: 10,
      feeAmount: 4_500,
      feeVat: 450,
      paymentFeeRate: 3,
      paymentFee: 1_350,
      paymentFeeVat: 135,
      payoutAmount: 38_565,
    });
  });

  it('신규 고객 첫 예약(X-209)은 법인 전환 뒤(tiered) 플랫폼 수수료에 5%p를 더하고, 오픈 기간(launch)에는 0%다', () => {
    const at = (mode: 'launch' | 'tiered', newCustomer?: boolean) =>
      calcSettlementFees({
        baseAmount: 45_000,
        discountRate: 10,
        paymentFeeRate: 3,
        mode,
        newCustomer,
      });
    expect(at('tiered', true)).toEqual({
      baseAmount: 45_000,
      feeRate: 15,
      feeAmount: 6_750,
      feeVat: 675,
      paymentFeeRate: 3,
      paymentFee: 1_350,
      paymentFeeVat: 135,
      payoutAmount: 36_090,
    });
    // 비우면 신규 고객이 아니다
    expect(at('tiered')).toMatchObject({ feeRate: 10, feeAmount: 4_500 });
    expect(at('tiered', false)).toMatchObject({ feeRate: 10, feeAmount: 4_500 });
    expect(at('launch', true)).toMatchObject({ feeRate: 0, feeAmount: 0, payoutAmount: 43_515 });
  });

  it('소수 비율도 오차 없이 원 미만만 버린다(그냥 곱하면 30,000 × 4.35%가 1,304가 된다)', () => {
    const at = (baseAmount: number, paymentFeeRate: number) =>
      calcSettlementFees({ baseAmount, discountRate: 10, paymentFeeRate, mode: 'launch' })
        .paymentFee;
    expect(at(30_000, 4.35)).toBe(1_305);
    expect(at(50_000, 2.55)).toBe(1_275);
    expect(at(25_000, 4.1)).toBe(1_025);
    expect(at(13_500, 3.3)).toBe(445);
    expect(at(33_333, 2.55)).toBe(849);
  });

  it('결제 수수료율이 정해지지 않았으면(null) 정산을 확정할 수 없어 에러(비율 모양 오류가 아니라 "아직 정해지지 않음")', () => {
    expect(() =>
      calcSettlementFees({ baseAmount: 45_000, discountRate: 10, paymentFeeRate: null }),
    ).toThrow(/아직 정해지지 않아서/);
  });

  it('결제 수수료율은 100%까지 받고(기준 금액 0원도 된다) 100%를 넘으면 에러', () => {
    const at = (paymentFeeRate: number, baseAmount = 45_000) =>
      calcSettlementFees({ baseAmount, discountRate: 10, paymentFeeRate, mode: 'launch' });
    expect(at(100).paymentFee).toBe(45_000);
    expect(at(3, 0)).toMatchObject({ paymentFee: 0, payoutAmount: 0 });
    expect(() => at(100.01)).toThrow(RangeError);
    expect(() => at(101)).toThrow(RangeError);
  });

  it.each([
    ['소수 셋째 자리 비율', { paymentFeeRate: 2.955 }],
    ['음수 비율', { paymentFeeRate: -1 }],
    ['선택지에 없는 할인율', { discountRate: 15 }],
    ['기준 금액이 소수', { baseAmount: 100.5 }],
    ['기준 금액이 음수', { baseAmount: -1 }],
  ])('%s → 에러', (_, change) => {
    expect(() =>
      calcSettlementFees({
        baseAmount: 45_000,
        discountRate: 10,
        paymentFeeRate: 3,
        mode: 'tiered',
        ...change,
      }),
    ).toThrow(RangeError);
  });
});

describe('allocatePenalties: 원장님 귀책 패널티 떼기', () => {
  const penalty = (id: string, day: number, amount = 5_000, collectedAmount = 0) => ({
    penaltyId: id,
    amount,
    collectedAmount,
    createdAt: new Date(`2026-11-0${day}T00:00:00Z`),
  });

  it('정산액이 충분하면 모두 떼고 남은 패널티는 없다', () => {
    expect(allocatePenalties(30_000, [penalty('p1', 1), penalty('p2', 2)])).toEqual({
      collections: [
        { penaltyId: 'p1', amount: 5_000 },
        { penaltyId: 'p2', amount: 5_000 },
      ],
      payoutAfter: 20_000,
      outstanding: [],
    });
  });

  it('모자라면 오래된 것부터 떼고, 남은 금액은 다음 정산으로 넘긴다', () => {
    expect(allocatePenalties(7_000, [penalty('p2', 2), penalty('p1', 1)])).toEqual({
      collections: [
        { penaltyId: 'p1', amount: 5_000 },
        { penaltyId: 'p2', amount: 2_000 },
      ],
      payoutAfter: 0,
      outstanding: [{ penaltyId: 'p2', remainingAmount: 3_000 }],
    });
  });

  it('이미 일부 걷은 패널티는 남은 금액만 뗀다', () => {
    expect(allocatePenalties(10_000, [penalty('p1', 1, 5_000, 3_000)])).toEqual({
      collections: [{ penaltyId: 'p1', amount: 2_000 }],
      payoutAfter: 8_000,
      outstanding: [],
    });
  });

  it('정산액이 0원이면 아무것도 떼지 않는다', () => {
    expect(allocatePenalties(0, [penalty('p1', 1)])).toEqual({
      collections: [],
      payoutAfter: 0,
      outstanding: [{ penaltyId: 'p1', remainingAmount: 5_000 }],
    });
  });

  it('다 걷은 패널티(걷은 금액 = 패널티)는 에러 없이 건너뛴다', () => {
    expect(allocatePenalties(10_000, [penalty('p1', 1, 5_000, 5_000)])).toEqual({
      collections: [],
      payoutAfter: 10_000,
      outstanding: [],
    });
  });

  it('정산액·패널티가 음수면 에러', () => {
    expect(() => allocatePenalties(-1, [])).toThrow(RangeError);
    expect(() => allocatePenalties(10_000, [penalty('p1', 1, -5_000)])).toThrow(RangeError);
  });

  it('걷은 금액이 패널티보다 크거나 금액이 소수면 에러', () => {
    expect(() => allocatePenalties(10_000, [penalty('p1', 1, 5_000, 6_000)])).toThrow(RangeError);
    expect(() => allocatePenalties(100.5, [])).toThrow(RangeError);
  });
});

describe('calcTuriShare: 투리 몫 입력 확인', () => {
  const fees = calcSettlementFees({
    baseAmount: 45_000,
    discountRate: 10,
    paymentFeeRate: 3,
    mode: 'launch',
  });
  const base = { fees, paidAmount: 45_000, refundAmount: 0, pgFee: 1_000, pgFeeVat: 100 };

  it('환불액이 결제액과 같으면(전액 환불) 카드에 남은 돈이 0원이고, 결제액보다 크면 에러', () => {
    expect(calcTuriShare({ ...base, refundAmount: 45_000, pgFee: 0, pgFeeVat: 0 })).toMatchObject({
      cardRemaining: 0,
      pgHeld: 0,
    });
    expect(() => calcTuriShare({ ...base, refundAmount: 45_001 })).toThrow(RangeError);
  });

  it.each(['paidAmount', 'refundAmount', 'pgFee', 'pgFeeVat'])(
    '%s가 음수거나 소수면 에러',
    (name) => {
      expect(() => calcTuriShare({ ...base, [name]: -1 })).toThrow(RangeError);
      expect(() => calcTuriShare({ ...base, [name]: 1.5 })).toThrow(RangeError);
    },
  );
});
