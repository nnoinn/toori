// 받지 않은 옵션 환불 신청(S-111 ③, #825)의 실패 코드와 화면 문구. 화면은 error.message를 그대로 보여주고, 코드로 다음 행동을 고른다.
// 화면과 서버 어디서나 가져올 수 있다. 로그인하지 않았으면 다른 서버 함수처럼 로그인 확인의 실패 코드(UNAUTHENTICATED 등)가 온다.

import type { Result } from '@/lib/result';

import type { OptionRefundBlockReason } from './option-refund-request-types';

/** 신청할 수 없는 이유마다 문구. 이유가 늘거나 빠지면 타입 검사가 막는다 */
const BLOCK_REASON_MESSAGES = {
  NOT_ALLOWED: '이 예약은 옵션 환불을 신청할 수 없어요',
  NOT_STARTED: '서비스가 시작된 뒤에 신청할 수 있어요',
  DEADLINE_PASSED: '옵션 환불을 신청할 수 있는 기한이 지났어요',
  REQUEST_PENDING: '답을 기다리는 신청이 있어요. 답이 오면 다시 신청할 수 있어요',
  NO_OPTIONS: '신청할 수 있는 옵션이 없어요',
} as const satisfies Record<OptionRefundBlockReason, string>;

export const OPTION_REFUND_REQUEST_ERRORS = {
  /** 없는 예약이거나 내 예약(원장님은 내 샵 예약)이 아님 */
  RESERVATION_NOT_FOUND: '예약을 찾을 수 없어요',
  ...BLOCK_REASON_MESSAGES,
  /** 고른 옵션이 없거나, 손님이 고른 옵션이 아니거나, 이미 돌려준·거절된·신청 중인 옵션 */
  INVALID_OPTIONS: '신청할 옵션을 다시 골라 주세요',
} as const;

export type OptionRefundRequestErrorCode = keyof typeof OPTION_REFUND_REQUEST_ERRORS;

export function optionRefundRequestFail(code: OptionRefundRequestErrorCode): Result<never> {
  return { ok: false, error: { code, message: OPTION_REFUND_REQUEST_ERRORS[code] } };
}
