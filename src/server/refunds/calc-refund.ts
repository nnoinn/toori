// 환불 계산 (X-202, 연결 #9, #15 W7). 서버에서만 부른다(화면은 직접 계산하지 않고 서버가 서버 시각으로 계산한 결과를 받는다).
// 취소 화면의 환불액 미리보기(C-503)와 실제 환불(W14)이 이 함수 하나를 같이 쓴다. 구간·비율은 정책값 REFUND_BANDS에서 온다.
//
// - 고객 환불은 실제 결제액(쿠폰을 뺀 카드 결제액, 고른 옵션 포함) 기준, 원장님 정산 기준 금액은 예약 금액(판매가 + 고른 옵션) 기준이다(쿠폰 규칙, S-111)
// - 원 미만이 생기면 위약금을 버린다. 고객 환불이 표시한 비율보다 적어지지 않게 하려고(10/28 강규민 결정)
// - 노쇼는 환불이 없어서 여기서 계산하지 않는다(위약금 100%, 정산 기준은 예약 금액, NO_SHOW_PENALTY_RATE)

import 'server-only';

import type { RefundBand } from '@/db/schema/refunds';
import { addHours } from '@/lib/time';
import { extendDeadline, type PausedPeriod } from '@/server/maintenance/extend';
import { REFUND_BANDS } from '@/server/policy';

/** 정책값 구간(minHoursLeft)마다 DB에 남기는 구간 이름(refunds.band) */
const BAND_BY_MIN_HOURS: Record<number, RefundBand> = {
  24: 'over_24h',
  6: '6h_to_24h',
  0: 'under_6h',
};

/** 점검(A-117)으로 취소할 수 없던 시간. 예약한 뒤의 점검만 센다 */
export type CancelPauses = { bookedAt: Date; periods: readonly PausedPeriod[] };

/**
 * 서비스 시작까지 남은 시간의 위약금 구간. 시작 시각이 지났으면 마지막 구간(100%).
 * pauses를 주면 점검으로 취소할 수 없던 시간만큼 구간이 늦게 바뀐다(12/23 nnoinn). 서비스 시작을 넘겨 늦추지는 않는다
 */
export function getPenaltyBand(
  startAt: Date,
  now: Date,
  pauses?: CancelPauses,
): { band: RefundBand; penaltyRate: number } {
  const last = REFUND_BANDS[REFUND_BANDS.length - 1];
  const matched =
    now < startAt
      ? (REFUND_BANDS.find((b) => now <= bandEndsAt(startAt, b.minHoursLeft, pauses)) ?? last)
      : last;
  const band = BAND_BY_MIN_HOURS[matched.minHoursLeft];
  if (!band) throw new Error(`환불 구간 이름이 없어요: ${matched.minHoursLeft}시간`);
  return { band, penaltyRate: matched.penaltyRate };
}

/** 이 구간으로 취소할 수 있는 마지막 시각 */
function bandEndsAt(startAt: Date, minHoursLeft: number, pauses?: CancelPauses): Date {
  const due = addHours(startAt, -minHoursLeft);
  return pauses ? extendDeadline(pauses.bookedAt, due, pauses.periods) : due;
}

export type RefundCalc = {
  /** refunds.band. 원장님 귀책이면 null */
  band: RefundBand | null;
  /** 위약금 비율(%) */
  penaltyRate: number;
  /** 고객에게 돌려줄 금액(실제 결제액 기준) */
  refundAmount: number;
  /** 결제액 − 환불액(refunds.penalty_amount) */
  penaltyAmount: number;
  /** 원장님 정산 기준 금액 = 예약 금액 × 위약금 비율(정산 계산 W8). 원장님 귀책이면 0 */
  ownerBaseAmount: number;
  /** 돌려줄 돈이 있는지. 없으면 취소 화면은 취소 버튼 대신 안내를 보여준다(C-503) */
  refundable: boolean;
};

/**
 * 예약 취소의 환불액. now는 서버 시각(getRequestNow)을 넘긴다.
 * paidAmount: 고객 실제 결제액(쿠폰을 뺀 금액), bookingAmount: 예약 금액(판매가 + 고른 옵션, 쿠폰 적용 전, bookingAmountOf)
 */
export function calcRefund(input: {
  paidAmount: number;
  bookingAmount: number;
  startAt: Date;
  now: Date;
  /** 고객 취소면 꼭 넣는다. 점검으로 취소할 수 없던 시간만큼 구간을 늦춘다(A-117) */
  pauses?: CancelPauses;
  /** 기본은 고객 취소. 원장님 귀책이면 남은 시간과 상관없이 전액 환불(S-409) */
  reason?: 'customer_cancel' | 'owner_fault';
}): RefundCalc {
  const { paidAmount, bookingAmount } = input;
  if (!Number.isInteger(bookingAmount) || bookingAmount <= 0) {
    throw new RangeError(`예약 금액이 올바르지 않아요: ${bookingAmount}`);
  }
  // 쿠폰은 예약 금액까지만 빼므로 결제액은 예약 금액보다 클 수 없다
  if (!Number.isInteger(paidAmount) || paidAmount < 0 || paidAmount > bookingAmount) {
    throw new RangeError(`결제액이 올바르지 않아요: ${paidAmount}`);
  }

  if (input.reason === 'owner_fault') {
    return {
      band: null,
      penaltyRate: 0,
      refundAmount: paidAmount,
      penaltyAmount: 0,
      ownerBaseAmount: 0,
      refundable: paidAmount > 0,
    };
  }

  const { band, penaltyRate } = getPenaltyBand(input.startAt, input.now, input.pauses);
  // 정수로만 계산한다(소수 오차 없이). 원 미만은 위약금에서 버린다
  const penaltyAmount = Math.floor((paidAmount * penaltyRate) / 100);
  const refundAmount = paidAmount - penaltyAmount;
  return {
    band,
    penaltyRate,
    refundAmount,
    penaltyAmount,
    ownerBaseAmount: Math.floor((bookingAmount * penaltyRate) / 100),
    refundable: refundAmount > 0,
  };
}
