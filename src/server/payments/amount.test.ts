// 결제 금액 (X-201, C-407). 판매가에서 쿠폰을 뺀 금액이 포트원 결제액이자 검증 기준이다.

import { describe, expect, it } from 'vitest';

import { bookingAmountOf, calcPaymentAmount } from './amount';

describe('calcPaymentAmount', () => {
  it('쿠폰이 없으면 판매가 그대로', () => {
    expect(calcPaymentAmount({ salePrice: 23_450 })).toEqual({
      salePrice: 23_450,
      optionsAmount: 0,
      bookingAmount: 23_450,
      couponAmount: 0,
      amount: 23_450,
    });
  });

  it('고른 옵션은 할인 없이 판매가에 더한다(정산 예시 3장 옵션 표: 45,000원 + 5,000원)', () => {
    expect(calcPaymentAmount({ salePrice: 45_000, optionsAmount: 5_000 })).toEqual({
      salePrice: 45_000,
      optionsAmount: 5_000,
      bookingAmount: 50_000,
      couponAmount: 0,
      amount: 50_000,
    });
  });

  it('옵션과 쿠폰을 같이 쓰면 예약 금액 − 쿠폰(50,000원 − 3,000원)', () => {
    expect(
      calcPaymentAmount({ salePrice: 45_000, optionsAmount: 5_000, couponAmount: 3_000 }),
    ).toEqual({
      salePrice: 45_000,
      optionsAmount: 5_000,
      bookingAmount: 50_000,
      couponAmount: 3_000,
      amount: 47_000,
    });
  });

  it('쿠폰을 쓰면 판매가 − 쿠폰(settlement-examples.md 3장: 45,000원 − 3,000원)', () => {
    expect(calcPaymentAmount({ salePrice: 45_000, couponAmount: 3_000 })).toMatchObject({
      couponAmount: 3_000,
      amount: 42_000,
    });
  });

  it('쿠폰이 판매가보다 크면 판매가까지만 뺀다(결제액 0원)', () => {
    expect(calcPaymentAmount({ salePrice: 2_500, couponAmount: 3_000 })).toEqual({
      salePrice: 2_500,
      optionsAmount: 0,
      bookingAmount: 2_500,
      couponAmount: 2_500,
      amount: 0,
    });
  });

  it('쿠폰은 옵션까지 더한 예약 금액까지 뺀다(판매가보다 커도 예약 금액보다 작으면 다 뺀다)', () => {
    expect(
      calcPaymentAmount({ salePrice: 2_500, optionsAmount: 1_000, couponAmount: 3_000 }),
    ).toMatchObject({ bookingAmount: 3_500, couponAmount: 3_000, amount: 500 });
    expect(
      calcPaymentAmount({ salePrice: 1_500, optionsAmount: 1_000, couponAmount: 3_000 }),
    ).toMatchObject({ bookingAmount: 2_500, couponAmount: 2_500, amount: 0 });
  });

  it.each([
    ['판매가 0', { salePrice: 0 }],
    ['판매가 소수', { salePrice: 100.5 }],
    ['쿠폰 음수', { salePrice: 10_000, couponAmount: -1 }],
    ['옵션 금액 음수', { salePrice: 10_000, optionsAmount: -1 }],
    ['옵션 금액 소수', { salePrice: 10_000, optionsAmount: 0.5 }],
  ])('%s → 에러', (_, input) => {
    expect(() => calcPaymentAmount(input)).toThrow(RangeError);
  });
});

describe('bookingAmountOf: 예약 금액(S-111)', () => {
  it('옵션이 없으면 판매가 그대로', () => {
    expect(bookingAmountOf({ salePrice: 45_000, optionsAmount: 0 })).toBe(45_000);
  });

  it('고른 옵션 금액(할인 없는 정가)을 더한다(정산 예시 3장 옵션 표: 45,000원 + 5,000원)', () => {
    expect(bookingAmountOf({ salePrice: 45_000, optionsAmount: 5_000 })).toBe(50_000);
  });

  it('방문 처리 때 뺀 옵션 금액은 뺀다(모두 빼면 판매가, 일부만 빼면 남은 옵션까지)', () => {
    expect(
      bookingAmountOf({ salePrice: 45_000, optionsAmount: 5_000, skippedOptionsAmount: 5_000 }),
    ).toBe(45_000);
    expect(
      bookingAmountOf({ salePrice: 45_000, optionsAmount: 8_000, skippedOptionsAmount: 3_000 }),
    ).toBe(50_000);
  });

  it.each([
    ['판매가 0', { salePrice: 0, optionsAmount: 0 }],
    ['판매가 소수', { salePrice: 100.5, optionsAmount: 0 }],
    ['옵션 금액 음수', { salePrice: 10_000, optionsAmount: -1 }],
    ['옵션 금액 소수', { salePrice: 10_000, optionsAmount: 0.5 }],
    ['뺀 옵션 금액 음수', { salePrice: 10_000, optionsAmount: 1_000, skippedOptionsAmount: -1 }],
    [
      '뺀 옵션 금액이 고른 옵션 금액보다 큼',
      { salePrice: 10_000, optionsAmount: 1_000, skippedOptionsAmount: 1_010 },
    ],
  ])('%s → 에러', (_, input) => {
    expect(() => bookingAmountOf(input)).toThrow(RangeError);
  });
});
