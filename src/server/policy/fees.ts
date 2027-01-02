// 수수료 정책 (연결 #5, Issue #48 4장, X-205, S-203). 계산 예시는 docs/settlement-examples.md 3장·4장.
// 수수료는 예약 금액(할인가 + 고른 옵션, 쿠폰 적용 전, S-111) 기준이고 VAT 별도다. 고객에게는 어떤 수수료도 붙이지 않는다.

import type { FeeGrade } from '@/db/schema/fee-grades';
import { kstDateKey } from '@/lib/time';

/**
 * 런칭일('YYYY-MM-DD', 한국 시간 0시부터). 비어 있거나 그 전이면 모든 예약의 플랫폼 수수료가 0%다(X-210).
 * 파트너를 저절로 주는 일(#1203의 두 번째 PR)이 들어가기 전에는 넣지 않는다. 넣으면 파트너가 될 샵도 일반 수수료를 낸다
 */
export const PLATFORM_FEE_LAUNCH_DATE: string | null = null;

/** 런칭일부터 이 달수 안에 가입하고 첫 매물까지 올린 샵이 파트너다(X-210) */
export const PARTNER_PERIOD_MONTHS = 6;

/** 플랫폼 수수료(투리의 중개 수수료)를 받지 않는 등급: 파트너와 우수(X-210). 결제 수수료는 등급과 상관없이 받는다 */
const PLATFORM_FEE_FREE_GRADES: readonly FeeGrade[] = ['partner', 'excellent'];

/** 할인율(%)별 플랫폼 수수료율(%). 일반 등급에만 쓴다. 원장님 약관에 적힌 값이라 바꾸려면 30일 전에 알려야 한다 */
export const PLATFORM_FEE_RATE_BY_DISCOUNT: Readonly<Record<number, number>> = {
  10: 10,
  20: 9,
  30: 8,
  40: 7,
  50: 6,
};

/** 플랫폼 수수료율 하한(%). 일반 등급에만 쓴다 */
export const MIN_PLATFORM_FEE_RATE = 6;

/**
 * 신규 고객 첫 예약(X-209, 11/26)에 더하는 플랫폼 수수료(%p). 일반 등급에만 더한다(수수료를 받지 않는 등급의 0%에는 더하지 않는다).
 * 예: 10% 할인 → 10% + 5%p = 15%. 신규 고객인지는 결제 확정 때 예약에 남긴 표시(reservations.new_customer)로 정한다
 */
export const NEW_CUSTOMER_FEE_SURCHARGE = 5;

/** 신규 고객 가산(X-209)을 적용하는지. 처음에는 끈다(12/29). 일반 샵이 생기기 전에 켤지 다시 정한다 */
export const NEW_CUSTOMER_FEE_SURCHARGE_ENABLED = false;

/**
 * 그 등급의 플랫폼 수수료율(%). 파트너와 우수는 0%, 일반은 할인율별 표다(X-210).
 * newCustomer면 신규 고객 가산(X-209)을 더하는데, 가산을 켰을 때만이다. surcharge는 정산 예시·테스트에서 켠 모습을 볼 때만 넘긴다.
 * 일반인데 표에 없는 할인율이면 엉뚱한 수수료로 계산하지 않도록 에러를 낸다
 */
export function getPlatformFeeRate(
  discountRate: number,
  grade: FeeGrade,
  {
    newCustomer = false,
    surcharge = NEW_CUSTOMER_FEE_SURCHARGE_ENABLED,
  }: { newCustomer?: boolean; surcharge?: boolean } = {},
): number {
  if (PLATFORM_FEE_FREE_GRADES.includes(grade)) return 0;
  const rate = PLATFORM_FEE_RATE_BY_DISCOUNT[discountRate];
  if (rate === undefined) {
    throw new RangeError(`수수료율 표에 없는 할인율이에요: ${discountRate}%`);
  }
  const tableRate = Math.max(rate, MIN_PLATFORM_FEE_RATE);
  return newCustomer && surcharge ? tableRate + NEW_CUSTOMER_FEE_SURCHARGE : tableRate;
}

/**
 * at에 확정되는 예약의 플랫폼 수수료율(%). 런칭 전(런칭일이 비어 있는 동안 포함)에는 등급과 상관없이 0%다.
 * 결제 확정(confirm-store.ts)이 이 값을 예약에 남기고, 정산은 다시 계산하지 않고 남긴 값만 쓴다(X-210).
 * 고객 취소 위약금·노쇼·합의 후 취소도 그 예약과 같은 비율이다. 두 번째 값은 테스트에서 런칭 뒤나 가산을 켠 모습을 볼 때만 넘긴다
 */
export function platformFeeRateAt(
  input: { at: Date; grade: FeeGrade; discountRate: number; newCustomer?: boolean },
  {
    launchDate = PLATFORM_FEE_LAUNCH_DATE,
    surcharge,
  }: { launchDate?: string | null; surcharge?: boolean } = {},
): number {
  if (launchDate === null || kstDateKey(input.at) < launchDate) return 0;
  return getPlatformFeeRate(input.discountRate, input.grade, {
    newCustomer: input.newCustomer,
    surcharge,
  });
}

/** 수수료 VAT(%) */
export const VAT_RATE = 10;

/**
 * 결제 수수료율(예약 금액의 N%, VAT 별도). 투리의 결제·정산 처리 대가로 원장님 정산액에서 뺀다(10/12).
 * PG 계약 뒤 정한다. 그 전에는 비워 두고, 이 값을 쓰는 화면은 "[미정]"으로 보여준다
 */
export const PAYMENT_FEE_RATE: number | null = null;
