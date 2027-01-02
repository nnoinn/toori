import { describe, expect, it } from 'vitest';

import { sumCancelPreviews } from './upcoming-reservation-totals';

const preview = (refundAmount: number, usedCouponAmount: number) => ({
  refundAmount,
  usedCouponAmount,
  compensationCouponAmount: 3_000,
  penaltyAmount: 5_000,
});

describe('sumCancelPreviews', () => {
  it('고른 예약의 환불·쿠폰·보상 쿠폰·패널티를 따로 더한다', () => {
    expect(
      sumCancelPreviews([{ preview: preview(14_000, 0) }, { preview: preview(20_500, 3_000) }]),
    ).toEqual({
      count: 2,
      refundAmount: 34_500,
      usedCouponAmount: 3_000,
      compensationCouponAmount: 6_000,
      penaltyAmount: 10_000,
    });
  });

  it('지금 취소할 수 없는 예약은 건수에도 금액에도 넣지 않는다', () => {
    expect(sumCancelPreviews([{ preview: null }, { preview: preview(14_000, 0) }])).toMatchObject({
      count: 1,
      refundAmount: 14_000,
      penaltyAmount: 5_000,
    });
  });

  it('고른 것이 없으면 모두 0', () => {
    expect(sumCancelPreviews([])).toEqual({
      count: 0,
      refundAmount: 0,
      usedCouponAmount: 0,
      compensationCouponAmount: 0,
      penaltyAmount: 0,
    });
  });
});
