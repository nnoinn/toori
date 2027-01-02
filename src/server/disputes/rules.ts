// 이의제기 접수 규칙 (C-507, A-104, 11/9·11/10 결정, #299). 계산만 한다. 화면은 이 계산 대신 getDisputeStatus 결과를 쓴다.
// 접수 기한 계산은 운영자 등록(A-104, W19 ②)과 정산 묶기(W20)도 이 함수를 쓴다.
//
// - 받기 시작: 예정·이용 완료 예약은 서비스 시작, 취소된 예약은 취소된 때(Q1)
// - 기한: 시작·방문·노쇼 처리·취소 중 가장 늦은 때부터 영업일 기준 48시간(토·일·공휴일 제외).
//   시작이 지났는데 원장님이 아직 방문·노쇼 처리를 안 했으면 처리 시각부터 세므로 아직 정해지지 않는다(null).
//   손님이 신청한 옵션 환불이 거절됐으면 거절된 때부터도 영업일 48시간이다(S-111 ③, 12/11 nnoinn). 그동안 정산하지 않는다
// - 종류: no_show는 노쇼 예약만, after_start는 시작 뒤·취소 아닌 예약만(노쇼면 서비스를 받지 않아서 뺀다), refund_exception은 모두(Q2)
// - 한 예약에 한 번(Q3)
// - 내용: 빈칸(공백만 있는 것 포함)만 막고, 안전 상한 5,000자(11/13 nnoinn, #360 2번)

import type { DisputeOutcome, DisputeType } from '@/db/schema/admin';
import type { ReservationStatus, VisitResult } from '@/db/schema/payments';
import { DISPUTE_CONTENT_LIMIT, DISPUTE_DEADLINE_BUSINESS_HOURS } from '@/server/policy/dispute';
import { addBusinessHours } from '@/server/policy/holidays';

import type { DisputeState } from './types';

/** 규칙에 필요한 예약 값 */
export type DisputeTarget = {
  status: ReservationStatus;
  startAt: Date;
  visitResult: VisitResult | null;
  visitRecordedAt: Date | null;
  cancelledAt: Date | null;
  /**
   * 받지 않은 옵션 환불 신청(S-111 ③)에서 옵션이 거절된 시각(여럿이면 가장 늦은 것). 거절된 옵션이 없으면 null.
   * 빠뜨리면 기한이 짧게 나와서 꼭 넣게 한다(DB 값은 refunds/option-refund-conditions.ts optionRejectedAt)
   */
  optionRejectedAt: Date | null;
  /** 예약 무효(A-108) 시각. 무효가 된 예약은 새 이의제기를 받지 않는다(11/22 nnoinn) */
  voidedAt: Date | null;
};

/** 접수 시각·종류 계산에 필요한 예약 값(무효 여부는 보지 않는다) */
type DisputeTimes = Omit<DisputeTarget, 'voidedAt'>;

/** 접수를 받기 시작하는 때 */
export function disputeOpensAt(target: DisputeTimes): Date {
  return target.status === 'cancelled' && target.cancelledAt ? target.cancelledAt : target.startAt;
}

/**
 * 접수 기한: 시작·방문·노쇼 처리·취소·옵션 환불 거절 중 가장 늦은 때부터 영업일 48시간.
 * 예정 예약(방문·노쇼 처리 전)은 아직 정해지지 않아서 null
 */
export function disputeDeadline(target: DisputeTimes): Date | null {
  if (target.status === 'confirmed') return null;
  const base = Math.max(
    target.startAt.getTime(),
    target.visitRecordedAt?.getTime() ?? 0,
    target.cancelledAt?.getTime() ?? 0,
    target.optionRejectedAt?.getTime() ?? 0,
  );
  return addBusinessHours(new Date(base), DISPUTE_DEADLINE_BUSINESS_HOURS);
}

/**
 * 이의제기 종류(DB 값 DISPUTE_TYPES와 같은 순서). 손님 화면의 이의제기 창도 이 파일을 가져와서, DB 표 정의를 값으로
 * 가져오지 않게 여기 따로 둔다(12/1, docs/conventions.md '화면과 서버 코드'). 종류가 빠지거나 남으면 타입 검사가 막고,
 * 순서가 DB 값과 같은지는 rules.test.ts가 본다
 */
export const DISPUTE_TYPE_ORDER = Object.keys({
  no_show: true,
  refund_exception: true,
  after_start: true,
} satisfies Record<DisputeType, true>) as DisputeType[];

/** 이 예약에서 고를 수 있는 종류(DISPUTE_TYPE_ORDER 순서) */
export function disputeTypes(target: DisputeTimes): DisputeType[] {
  const noShow = target.visitResult === 'no_show';
  return DISPUTE_TYPE_ORDER.filter((type) => {
    if (type === 'no_show') return noShow;
    if (type === 'after_start') return target.status !== 'cancelled' && !noShow;
    return true;
  });
}

/**
 * 지금 접수할 수 없는 이유. 접수할 수 있으면 null.
 * 무효가 된 예약(RESERVATION_VOIDED)은 사용한 쿠폰까지 전액 돌려준 뒤라 새 이의제기를 받지 않는다(11/22 nnoinn).
 * 이미 접수한 이의제기는 그대로 보여 준다(ALREADY_SUBMITTED가 먼저)
 */
export function disputeBlockReason(
  target: DisputeTarget,
  hasDispute: boolean,
  now: Date,
): 'ALREADY_SUBMITTED' | 'RESERVATION_VOIDED' | 'NOT_OPEN_YET' | 'DEADLINE_PASSED' | null {
  if (hasDispute) return 'ALREADY_SUBMITTED';
  if (target.voidedAt) return 'RESERVATION_VOIDED';
  if (now.getTime() < disputeOpensAt(target).getTime()) return 'NOT_OPEN_YET';
  const deadline = disputeDeadline(target);
  if (deadline && now.getTime() >= deadline.getTime()) return 'DEADLINE_PASSED';
  return null;
}

/** 화면이 고를 칸 */
export function disputeState(target: DisputeTarget, hasDispute: boolean, now: Date): DisputeState {
  const reason = disputeBlockReason(target, hasDispute, now);
  if (reason === 'ALREADY_SUBMITTED') return 'submitted';
  // 무효가 된 예약은 칸을 그리지 않는다(시작 전 예약처럼). 화면은 고치지 않아도 된다
  if (reason === 'NOT_OPEN_YET' || reason === 'RESERVATION_VOIDED') return 'not_open';
  if (reason === 'DEADLINE_PASSED') return 'closed';
  return 'open';
}

/**
 * 내용 확인(11/13 nnoinn). 앞뒤 공백을 뺀 길이로 센다. 빈칸이면 DISPUTE_CONTENT_REQUIRED,
 * 안전 상한(DISPUTE_CONTENT_LIMIT)을 넘으면 DISPUTE_CONTENT_TOO_LONG, 괜찮으면 null.
 * 고객 접수와 운영자 등록이 같이 쓰고, 화면도 같은 기준을 쓰도록 가져다 쓸 수 있다
 */
export function disputeContentProblem(
  content: string,
): 'DISPUTE_CONTENT_REQUIRED' | 'DISPUTE_CONTENT_TOO_LONG' | null {
  const length = content.trim().length;
  if (length === 0) return 'DISPUTE_CONTENT_REQUIRED';
  if (length > DISPUTE_CONTENT_LIMIT) return 'DISPUTE_CONTENT_TOO_LONG';
  return null;
}

/**
 * 지금 고를 수 있는 결론(#350 nnoinn 리뷰 1번). 돈이 오가는 결론(환불 예외 refund_exception, 원장님 귀책 취소로 바꿈
 * owner_fault_cancel)은 처리 기능이 생길 때까지 고를 수 없다(화면은 "준비 중"). 그동안 이의제기는 확인 중(open)으로 남아
 * 정산 보류도 그대로다. 기능이 생기면 여기에 하나씩 더한다(DB 목록에는 이미 있다).
 * 무효(voided)는 여기서 고르지 않는다. 예약 상세의 [예약 무효]로 처리하면 무효가 끝날 때 결론이 저절로 기록된다(void-store.ts finishVoid, 11/22).
 * 원장님 귀책 취소로 바꿈도 환불을 거쳐야 해서 여기에 더하지 않는다. 서버 함수 changeToOwnerFault(refunds/dispute-owner-fault.ts)가
 * 환불을 끝낸 뒤 결론을 기록하고, 화면은 다음 PR에서 붙인다
 */
export const READY_DISPUTE_OUTCOMES = [
  'no_show_confirmed',
  'no_show_reversed',
  'no_change',
] as const satisfies readonly DisputeOutcome[];

/**
 * 이 결론을 지금 기록할 수 없는 이유. 기록할 수 있으면 null.
 * - OUTCOME_NOT_READY: 처리 기능이 준비 중인 결론
 * - OUTCOME_NOT_ALLOWED: 노쇼 확정·노쇼 취소는 노쇼로 처리된 예약에서만
 */
export function outcomeBlockReason(
  outcome: DisputeOutcome,
  reservation: { visitResult: VisitResult | null },
): 'OUTCOME_NOT_READY' | 'OUTCOME_NOT_ALLOWED' | null {
  if (!(READY_DISPUTE_OUTCOMES as readonly DisputeOutcome[]).includes(outcome)) {
    return 'OUTCOME_NOT_READY';
  }
  const aboutNoShow = outcome === 'no_show_confirmed' || outcome === 'no_show_reversed';
  if (aboutNoShow && reservation.visitResult !== 'no_show') return 'OUTCOME_NOT_ALLOWED';
  return null;
}
