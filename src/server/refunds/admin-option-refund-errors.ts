// 운영자가 옵션 환불 신청에 대신 답할 때(S-111 ③ 4번, #825)의 실패 코드와 화면 문구. 원장님 답과 같은 실패는 같은 문구를 쓴다.
// 화면과 서버 어디서나 가져올 수 있다.

import { fail } from '@/lib/result';
import { ADMIN_REASON_LIMIT } from '@/server/policy/admin';

import { OPTION_REFUND_REQUEST_ERRORS } from './option-refund-request-errors';

export const ADMIN_OPTION_REFUND_ERRORS = {
  RESERVATION_NOT_FOUND: OPTION_REFUND_REQUEST_ERRORS.RESERVATION_NOT_FOUND,
  /** 이 예약의 신청이 아니거나, 돌려줄 옵션이 신청한 옵션이 아니거나, 거절 사유가 너무 길다 */
  INVALID_INPUT: OPTION_REFUND_REQUEST_ERRORS.INVALID_INPUT,
  REFUND_IN_PROGRESS: OPTION_REFUND_REQUEST_ERRORS.REFUND_IN_PROGRESS,
  /** 운영자 처리 기록에 남길 사유가 빈칸(공백만 포함) */
  REASON_REQUIRED: '처리 사유를 적어 주세요',
  REASON_TOO_LONG: `처리 사유는 ${ADMIN_REASON_LIMIT.toLocaleString('ko-KR')}자까지 쓸 수 있어요`,
  /** 거절한 옵션이 있는데 손님에게 보일 사유가 없다 */
  REJECT_REASON_REQUIRED: '거절하는 옵션이 있으면 손님에게 보일 거절 사유를 적어 주세요',
  /** 이미 답했거나, 예약이 취소·무효로 끝나 닫혔다 */
  NOT_OPEN: '이미 답했거나 닫힌 신청이에요',
  /** 원장님이 답할 시간(24시간)이 아직 남았다 */
  OWNER_TURN: '아직 원장님이 답할 수 있는 신청이에요. 답하지 않으면 운영자 확인으로 넘어와요',
  /** 방문·노쇼 처리 전이다 */
  VISIT_NOT_RECORDED: '아직 방문·노쇼 처리 전이에요. 방문 완료로 처리할 때 같이 답해 주세요',
  /** 노쇼로 처리된 예약은 옵션을 돌려줄 수 없다 */
  NO_SHOW: '노쇼로 처리된 예약은 옵션을 돌려줄 수 없어요. 손님이 왔다면 먼저 방문으로 바꿔 주세요',
} as const;

export type AdminOptionRefundErrorCode = keyof typeof ADMIN_OPTION_REFUND_ERRORS;

export function adminOptionRefundFail(code: AdminOptionRefundErrorCode) {
  return fail(code, ADMIN_OPTION_REFUND_ERRORS[code]);
}
