// 원장님 매물 등록 가격 미리보기 (S-203, 연결 #10, #129). 계산만 하는 함수라 화면('use client')에서 바로 부른다.
// 정가·할인율을 바꿀 때마다 즉시 다시 계산한다. 매물을 저장할 때 판매가는 서버가 같은 계산(calcSalePrice)으로 다시 정한다.

import type { FeeGrade } from '@/db/schema/fee-grades';
import type { ShopFeeOutlook } from '@/server/fee-grades';
import {
  calcSalePrice,
  getPlatformFeeRate,
  PAYMENT_FEE_RATE,
  PLATFORM_FEE_LAUNCH_DATE,
} from '@/server/policy';

import { calcSettlementFees } from './calc-settlement';

export type SettlementPreview = {
  /** 할인가 = 정가 × (1 − 할인율), 원 미만 버림 */
  salePrice: number;
  /** 런칭일을 정하기 전에는 0(X-210) */
  platformFeeRate: number;
  platformFee: number;
  platformFeeVat: number;
  /** 결제 수수료율(판매가의 N%). PG 계약 전이라 정해지기 전에는 null("PG 계약 후 확정") */
  paymentFeeRate: number | null;
  paymentFee: number | null;
  paymentFeeVat: number | null;
  /** 정산 예정액(이용 완료 기준). 결제 수수료율이 정해지기 전에는 null */
  payoutAmount: number | null;
};

/**
 * 이 매물에 적용될 것으로 보여 줄 등급(S-203, X-210). 화면은 이 값을 previewSettlement의 grade로 넘긴다.
 * 매물이 시작하기 전에 혜택이 끝나면 일반으로 본다(보여 준 것보다 적게 정산하는 일이 없게).
 * 아직 파트너가 아니어도 기간 안에 게시되는 매물이면 게시되면서 파트너가 되므로 파트너로 본다
 */
export function slotFeeGrade(
  outlook: ShopFeeOutlook,
  slot: { publishAt: Date; startAt: Date },
): FeeGrade {
  const { grade, endsAt, partnerUntil } = outlook;
  if (grade !== 'standard' && (endsAt === null || slot.startAt <= endsAt)) return grade;
  return partnerUntil !== null && slot.publishAt < partnerUntil ? 'partner' : 'standard';
}

/**
 * grade는 slotFeeGrade로 고른 등급이다. 넘기지 않으면 일반으로 계산한다(보여 준 것보다 적게 정산하지 않게).
 * options는 테스트에서 정해진 뒤의 모습을 볼 때만 넘긴다. 화면에서는 넘기지 않는다(정책값을 쓴다)
 */
export function previewSettlement(
  input: { listPrice: number; discountRate: number; grade?: FeeGrade },
  options: { paymentFeeRate?: number | null; launchDate?: string | null } = {},
): SettlementPreview {
  const { paymentFeeRate = PAYMENT_FEE_RATE, launchDate = PLATFORM_FEE_LAUNCH_DATE } = options;
  if (!Number.isInteger(input.listPrice) || input.listPrice <= 0) {
    throw new RangeError(`정가가 올바르지 않아요: ${input.listPrice}`);
  }
  const salePrice = calcSalePrice(input.listPrice, input.discountRate);
  // 선택지에 없는 할인율이면 런칭 전이나 수수료를 받지 않는 등급이어도 여기서 에러를 낸다
  const standardRate = getPlatformFeeRate(input.discountRate, 'standard');
  const gradeRate = input.grade
    ? getPlatformFeeRate(input.discountRate, input.grade)
    : standardRate;
  // 결제 수수료율이 없으면 플랫폼 수수료만 계산한다(0%를 넣어 계산하고 결제 수수료 칸은 비운다)
  const fees = calcSettlementFees({
    baseAmount: salePrice,
    platformFeeRate: launchDate === null ? 0 : gradeRate,
    paymentFeeRate: paymentFeeRate ?? 0,
  });
  const known = paymentFeeRate !== null;
  return {
    salePrice,
    platformFeeRate: fees.feeRate,
    platformFee: fees.feeAmount,
    platformFeeVat: fees.feeVat,
    paymentFeeRate: known ? fees.paymentFeeRate : null,
    paymentFee: known ? fees.paymentFee : null,
    paymentFeeVat: known ? fees.paymentFeeVat : null,
    payoutAmount: known ? fees.payoutAmount : null,
  };
}
