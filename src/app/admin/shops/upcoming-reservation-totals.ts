// 한 샵의 시작 전 예약을 한꺼번에 취소할 때 확인 창에 보여 줄 합계(OPS-21). 화면에서 고른 줄이 바뀔 때마다 계산한다.
// 한 건의 금액은 서버가 정한 값(OwnerFaultCancelPreview)이고 여기서는 더하기만 한다

import type { OwnerFaultCancelPreview } from '@/server/refunds/types';

export type CancelTotals = {
  count: number;
  /** 손님들에게 돌려줄 금액 */
  refundAmount: number;
  /** 손님들이 사용한 쿠폰(돌려준다) */
  usedCouponAmount: number;
  /** 손님들에게 주는 보상 쿠폰 */
  compensationCouponAmount: number;
  /** 원장님 패널티 */
  penaltyAmount: number;
};

/** 고른 예약의 합계. 지금 취소할 수 없는 예약(preview가 null)은 세지 않는다 */
export function sumCancelPreviews(
  rows: readonly {
    preview: Pick<
      OwnerFaultCancelPreview,
      'refundAmount' | 'usedCouponAmount' | 'compensationCouponAmount' | 'penaltyAmount'
    > | null;
  }[],
): CancelTotals {
  const totals: CancelTotals = {
    count: 0,
    refundAmount: 0,
    usedCouponAmount: 0,
    compensationCouponAmount: 0,
    penaltyAmount: 0,
  };
  for (const { preview } of rows) {
    if (!preview) continue;
    totals.count += 1;
    totals.refundAmount += preview.refundAmount;
    totals.usedCouponAmount += preview.usedCouponAmount;
    totals.compensationCouponAmount += preview.compensationCouponAmount;
    totals.penaltyAmount += preview.penaltyAmount;
  }
  return totals;
}
