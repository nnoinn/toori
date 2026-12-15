// 방문·노쇼를 처리할 수 있는지 (S-405, 연결 #11, #130). 화면과 서버 어디서나 가져올 수 있다.
// recordVisit이 이 규칙으로 막고, 원장님 예약 상세(S-403)는 canRecordVisit으로 '방문 완료'·'노쇼' 버튼을 보여줄지 정한다.
// 방문 처리 때 뺀 옵션(S-111 ②, #659)의 확인과 돌려줄 금액은 pickSkippedOptions가 정한다.

import type { ReservationStatus, VisitResult } from '@/db/schema';
import type { ExtraOption } from '@/db/schema/shops';
import { pickExtraOptions } from '@/server/payments/options';

import type { VisitErrorCode } from './errors';

export type VisitTarget = {
  status: ReservationStatus;
  visitResult: VisitResult | null;
  /** 매물(서비스) 시작 시각 */
  startAt: Date;
};

/** 지금 처리할 수 없으면 그 실패 코드, 처리할 수 있으면 null. now는 서버 시각(getRequestNow)을 넘긴다 */
export function visitBlockReason(
  target: VisitTarget,
  now: Date,
): Exclude<
  VisitErrorCode,
  'INVALID_INPUT' | 'RESERVATION_NOT_FOUND' | 'CANCEL_IN_PROGRESS' | 'REASON_REQUIRED'
> | null {
  if (target.status === 'cancelled') return 'NOT_RESERVED';
  if (target.status === 'completed' || target.visitResult !== null) return 'ALREADY_RECORDED';
  // 시작 시각부터 처리할 수 있다(기술 가이드 S-405 "서비스 시작 시각 이후에만")
  if (now.getTime() < target.startAt.getTime()) return 'TOO_EARLY';
  return null;
}

/** '방문 완료'·'노쇼' 버튼을 보여줄지: 예약됨이고 아직 처리하지 않았고 시작 시각이 지났으면 true */
export function canRecordVisit(target: VisitTarget, now: Date): boolean {
  return visitBlockReason(target, now) === null;
}

/** 방문 처리 때 뺀 옵션과 돌려줄 금액 */
export type SkippedOptions = {
  /** 뺀 옵션 id(주문에 복사된 순서) */
  optionIds: string[];
  /** 뺀 옵션 이름(같은 순서). 알림에 쓴다 */
  optionNames: string[];
  /** 뺀 옵션 금액 합. 정산 기준 금액에서 빠진다 */
  optionsAmount: number;
  /** 손님에게 돌려줄 금액. 0이면 돌려주지 않는다 */
  refundAmount: number;
};

/**
 * 방문 처리 때 뺀 옵션(S-111 ②, #659 2·3장)을 확인하고 돌려줄 금액을 정한다. 뺄 수 없으면 null(INVALID_INPUT).
 * - 🟡 노쇼에는 옵션을 뺄 수 없다(S-111 4번). 손님이 고른 옵션(주문에 복사한 줄)만 뺄 수 있고 같은 id를 두 번 넣을 수 없다
 * - 돌려줄 금액은 뺀 옵션 금액이되 🟡 아직 돌려주지 않은 결제액까지만이다. 쿠폰으로 결제액이 작아도 낸 돈보다 많이 돌려주지 않는다
 */
export function pickSkippedOptions(input: {
  result: VisitResult;
  /** 손님이 고른 옵션 줄(orders.extra_options) */
  orderOptions: readonly ExtraOption[];
  skippedOptionIds: readonly string[];
  /** 실제 결제액(orders.amount) */
  paidAmount: number;
  /** 이미 돌려준 금액(이 주문의 끝난 환불 합계) */
  refundedAmount: number;
}): SkippedOptions | null {
  if (input.skippedOptionIds.length === 0) {
    return { optionIds: [], optionNames: [], optionsAmount: 0, refundAmount: 0 };
  }
  if (input.result !== 'visited') return null;
  const picked = pickExtraOptions(input.orderOptions, input.skippedOptionIds);
  if (!picked) return null;
  const refundable = Math.max(0, input.paidAmount - input.refundedAmount);
  return {
    optionIds: picked.options.map((option) => option.id),
    optionNames: picked.options.map((option) => option.name),
    optionsAmount: picked.optionsAmount,
    refundAmount: Math.min(picked.optionsAmount, refundable),
  };
}
