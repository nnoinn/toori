// 이의제기 결론 [원장님 사정 취소로 바꿈](A-104)의 실패 코드와 화면 문구. 화면은 error.message를 그대로 보여준다. 화면과 서버 어디서나 가져올 수 있다.

import type { ResultError } from '@/lib/result';
import { DISPUTE_ERRORS } from '@/server/disputes/errors';

export const OWNER_FAULT_CHANGE_ERRORS = {
  /** 없는 이의제기 */
  DISPUTE_NOT_FOUND: DISPUTE_ERRORS.DISPUTE_NOT_FOUND,
  /** 이미 결론을 기록한 이의제기. 그사이 다른 쪽(정리 작업 등)이 끝낸 경우도 이 코드다 */
  ALREADY_RESOLVED: DISPUTE_ERRORS.ALREADY_RESOLVED,
  /** 결론 메모가 빈칸(공백만 포함) */
  MEMO_REQUIRED: DISPUTE_ERRORS.MEMO_REQUIRED,
  /** 결론 메모가 상한을 넘음(화면은 그 전에 입력을 멈춘다) */
  DISPUTE_CONTENT_TOO_LONG: DISPUTE_ERRORS.DISPUTE_CONTENT_TOO_LONG,
  /** 이미 무효로 한 예약 */
  ALREADY_VOIDED: '이미 무효로 처리한 예약이에요',
  /** 손님이 먼저 취소한 예약(12/29 nnoinn) */
  CUSTOMER_CANCELLED:
    '손님이 취소한 예약은 바꿀 수 없어요. 원장님이 전액 환불에 동의하면 예약 무효로 처리해 주세요',
  /** 합의 후 취소·원장님 사정 취소·운영자 취소로 이미 취소된 예약 */
  ALREADY_CANCELLED: '이미 취소된 예약은 바꿀 수 없어요',
  /** 정산에 묶인 예약 */
  SETTLEMENT_BUNDLED: '이미 정산에 묶인 예약이라 바꿀 수 없어요',
  /** 다른 환불이 진행 중(무효, 옵션 환불, 합의 후 취소, 다른 운영자가 먼저 누름) */
  REFUND_IN_PROGRESS: '진행 중인 환불이 있어요. 환불이 끝난 뒤에 다시 시도해 주세요',
  /** 포트원 환불 결과를 기다림. 정리 작업이 마무리한다 */
  CHANGE_FINISHING: '환불 결과를 기다리고 있어요. 잠시 뒤 정리 작업이 취소를 마무리해요',
  /** 포트원이 환불하지 않음(돌아간 돈이 없다). 예약과 이의제기는 그대로다 */
  REFUND_FAILED: '환불하지 못했어요. 예약은 그대로예요. 잠시 후 다시 시도해 주세요',
} as const;

export type OwnerFaultChangeErrorCode = keyof typeof OWNER_FAULT_CHANGE_ERRORS;

export type OwnerFaultChangeResult<T> = { ok: true; data: T } | { ok: false; error: ResultError };

export function ownerFaultChangeFail(code: OwnerFaultChangeErrorCode): {
  ok: false;
  error: ResultError;
} {
  return { ok: false, error: { code, message: OWNER_FAULT_CHANGE_ERRORS[code] } };
}
