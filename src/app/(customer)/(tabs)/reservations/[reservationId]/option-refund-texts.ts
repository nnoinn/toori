// 내 예약 상세의 받지 않은 옵션 환불 신청 칸 문구 (S-111 ③, #825). 숫자는 정책값에서, 서비스 이름은 SITE_NAME에서 가져온다.
// 화면은 시각을 비교하지 않고 서버(getOptionRefundStatus)가 준 상태·시각을 그대로 문구로 바꾼다.

import { SITE_NAME } from '@/lib/site';
import { formatKst } from '@/lib/time';
import { DISPUTE_DEADLINE_BUSINESS_HOURS } from '@/server/policy/dispute';
import { OPTION_REFUND_ANSWER_HOURS } from '@/server/policy/refund';
import type {
  OptionRefundItemResult,
  OptionRefundRequestStatus,
} from '@/server/refunds/option-refund-request-types';

/** 신청한 적 없을 때 칸 제목 */
export const OPTION_REFUND_ASK_TITLE = '받지 않은 옵션이 있나요?';
/** 신청이 있을 때 칸 제목. [옵션 환불 신청] 버튼과 고르는 창 제목도 같다 */
export const OPTION_REFUND_TITLE = '옵션 환불 신청';

/** 신청 기한까지. 원장님이 아직 방문 처리 전이면 기한이 정해지지 않아서 deadlineAt이 null이다(이의제기 접수 기한과 같다) */
function untilDeadline(deadlineAt: string | null): string {
  return deadlineAt
    ? `${formatKst(new Date(deadlineAt))}까지`
    : `원장님이 방문 처리한 뒤 영업일 기준 ${DISPUTE_DEADLINE_BUSINESS_HOURS}시간까지`;
}

/** 아직 신청하지 않았을 때 안내 */
export function optionRefundAskText(deadlineAt: string | null): string {
  return `결제한 옵션 중 받지 않은 것은 ${untilDeadline(deadlineAt)} 환불을 신청할 수 있어요.`;
}

/** 답을 받은 뒤에도 신청할 수 있는 옵션이 남았을 때 */
export function optionRefundMoreText(deadlineAt: string | null): string {
  return `받지 않은 옵션이 더 있으면 ${untilDeadline(deadlineAt)} 신청할 수 있어요.`;
}

/** 신청 상태 배지. 답을 받았으면 배지 대신 옵션마다 결과를 붙인다 */
export const OPTION_REFUND_STATUS_BADGES: Record<OptionRefundRequestStatus, string | null> = {
  pending: '원장님 확인 중',
  admin_review: `${SITE_NAME} 확인 중`,
  answered: null,
  closed: '닫힘',
};

/** 옵션마다 결과(원장님 예약 상세의 [돌려주기]·[거절]과 같은 말) */
export const OPTION_REFUND_RESULT_LABELS: Record<OptionRefundItemResult, string> = {
  refunded: '돌려줌',
  rejected: '거절',
};

export function optionRefundRequestedText(requestedAt: string): string {
  return `${formatKst(new Date(requestedAt))}에 신청했어요.`;
}

/** 원장님 답을 기다릴 때. 답 기한이 지나면 서버가 운영자 확인으로 넘긴다 */
export function optionRefundPendingText(answerDueAt: string): string {
  return `원장님이 ${formatKst(new Date(answerDueAt))}까지 답해요. 답이 없으면 ${SITE_NAME}가 확인해요.`;
}

/** 운영자 확인(원장님이 기한 안에 답하지 않았거나 노쇼로 처리했을 때) */
export const OPTION_REFUND_ADMIN_REVIEW = `${SITE_NAME}가 확인하고 있어요. 확인이 끝나면 알려 드릴게요.`;

/** 예약이 무효·합의 후 취소처럼 다른 길로 끝나 답을 기다리던 신청이 닫혔을 때 */
export const OPTION_REFUND_CLOSED = '예약이 취소되거나 무효가 되어 신청을 닫았어요.';

/** 돌려주는 옵션이 있을 때. 쿠폰을 썼으면 낸 돈까지만 돌려주므로 금액은 환불 내역에서 본다 */
export const OPTION_REFUND_REFUNDED_NOTE = '돌려받는 금액은 환불이 끝나면 위 환불 내역에 보여요.';

export function optionRefundRejectReasonText(rejectReason: string): string {
  return `거절 사유: ${rejectReason}`;
}

/** 거절된 옵션이 있을 때(12/13 nnoinn: 다시 신청하지 못하고 이의제기로 넘긴다) */
export const OPTION_REFUND_REJECTED_NOTE = '거절된 옵션은 다시 신청할 수 없어요.';
/** 이의제기를 받을 수 있을 때만 거절 안내 뒤에 붙인다. 바로 아래 이의제기 칸으로 이어 준다(C-507) */
export const OPTION_REFUND_DISPUTE_BELOW = '받지 못했다면 아래 이의제기로 알려 주세요.';

// 고르는 창

export const OPTION_REFUND_DIALOG_DESCRIPTION = `받지 않은 옵션을 골라 주세요. 원장님이 확인하고 ${OPTION_REFUND_ANSWER_HOURS}시간 안에 답해요.`;
export const OPTION_REFUND_PICK_LEGEND = '받지 않은 옵션';
export const OPTION_REFUND_SUBMIT = '신청하기';
export const OPTION_REFUND_SUBMITTING = '신청하는 중…';
export const OPTION_REFUND_DONE_TITLE = '신청했어요';

export function optionRefundDoneText(answerDueAt: string): string {
  return `원장님이 ${formatKst(new Date(answerDueAt))}까지 답해요. 답이 오면 알려 드릴게요.`;
}

/** 서버 함수를 부르지 못했을 때(네트워크 끊김 등). 서버가 답한 실패는 error.message를 그대로 보여 준다 */
export const OPTION_REFUND_SUBMIT_FAILED = '신청하지 못했어요. 잠시 후 다시 시도해 주세요';
