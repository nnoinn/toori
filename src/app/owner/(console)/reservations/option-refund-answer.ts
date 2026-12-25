// 원장님이 손님의 받지 않은 옵션 환불 신청(S-111 ③, #825)에 답하는 칸의 문구와 계산. 화면과 서버 어디서나 가져올 수 있다.
// - 방문 처리 전: 방문 완료 창에서 신청한 옵션을 체크가 풀린 채로 열고, 다시 체크하면 거절이라 사유를 받는다(12/11 nnoinn)
// - 방문 처리 뒤: 예약 상세 카드에서 옵션마다 [돌려주기]·[거절]을 고르고 [답하기](respondOptionRefund)
// 시각은 비교하지 않고 서버(getOptionRefundRequest)가 준 상태를 그대로 쓴다. 답 기한이 지나면 서버가 운영자 확인으로 보여 준다.

import { formatWon } from '@/lib/format';
import { SITE_NAME } from '@/lib/site';
import { formatKst } from '@/lib/time';
import { OPTION_REFUND_REJECT_REASON_LIMIT } from '@/server/policy/refund';
import type { OptionRefundRequestErrorCode } from '@/server/refunds/option-refund-request-errors';
import type {
  OptionRefundItemResult,
  OptionRefundRequestStatus,
  OwnerOptionRefundRequestView,
} from '@/server/refunds/option-refund-request-types';

import type { ReservationView } from './reservation-detail';

export const OWNER_OPTION_REFUND_TEXTS = {
  title: '옵션 환불 신청',
  /** 방문 완료 창에서 손님이 신청한 옵션 옆 표시 */
  requestedMark: '손님 환불 신청',
  /** 방문 완료 창: 신청이 있을 때 옵션 칸 안내 */
  visitHint:
    '손님이 받지 않았다고 환불을 신청한 옵션은 체크를 풀어 두었어요. 서비스했다면 다시 체크하고 거절 사유를 적어 주세요.',
  loading: '손님의 옵션 환불 신청을 확인하는 중이에요…',
  loadFailed: '손님의 옵션 환불 신청을 불러오지 못했어요. 창을 닫고 다시 열어 주세요.',
  /** 방문 완료·노쇼 창: 창을 연 뒤 신청이 새로 왔을 때. 처리하지 않고 새 신청을 보여 준다(#1034 원-20) */
  newRequest: '그사이 손님이 옵션 환불을 신청했어요. 확인하고 다시 눌러 주세요.',
  /** 보이던 신청이 그사이 답을 기다리지 않게 됐을 때(투리가 대신 답함 등) */
  requestChanged: '그사이 손님의 옵션 환불 신청이 바뀌었어요. 확인하고 다시 눌러 주세요.',
  /** 처리하기 전에 신청을 다시 읽지 못했을 때 */
  recheckFailed:
    '손님의 옵션 환불 신청을 확인하지 못해서 아직 처리하지 않았어요. 잠시 후 다시 눌러 주세요.',
  rejectReasonLabel: '거절 사유',
  rejectReasonHint: `손님에게 보여요. 손님은 받지 못했다면 이의제기로 ${SITE_NAME}에 알릴 수 있어요.`,
  /** 노쇼 창: 신청이 있을 때(🟡 12/13, 노쇼면 운영자 확인으로 넘긴다) */
  noShowNote: `노쇼로 처리하면 손님의 옵션 환불 신청은 ${SITE_NAME}가 확인해요.`,
  /** 예약 상세 카드 */
  refund: '돌려주기',
  reject: '거절',
  submit: '답하기',
  submitting: '답하는 중…',
  answerInVisit: '방문 완료 처리 창에서 같이 답해 주세요. 신청한 옵션은 체크가 풀린 채로 열려요.',
  answerNote: '돌려준 옵션 금액은 손님에게 환불되고 정산에서도 빠져요. 답하면 바꿀 수 없어요.',
  adminReview: `답할 시간이 지났거나 노쇼로 처리해서 ${SITE_NAME}가 확인하고 있어요.`,
  closed: '예약이 취소되거나 무효가 되어 신청이 닫혔어요.',
  answeredByAdmin: `${SITE_NAME}가 대신 답했어요.`,
} as const;

/** 카드 오른쪽 위 배지(상태마다) */
export const OWNER_OPTION_REFUND_BADGES: Record<OptionRefundRequestStatus, string> = {
  pending: '답 필요',
  admin_review: `${SITE_NAME} 확인 중`,
  answered: '답함',
  closed: '닫힘',
};

/** 옵션마다 결과(손님 화면의 '돌려줌'·'거절'과 같은 말) */
export const OWNER_OPTION_REFUND_RESULT_LABELS: Record<OptionRefundItemResult, string> = {
  refunded: '돌려줌',
  rejected: '거절',
};

export function ownerOptionRefundRequestedText(requestedAt: string): string {
  return `${formatKst(new Date(requestedAt))}에 손님이 신청했어요.`;
}

export function ownerOptionRefundDueText(answerDueAt: string): string {
  return `${formatKst(new Date(answerDueAt))}까지 답해 주세요. 답이 없으면 ${SITE_NAME}가 확인해요.`;
}

export function ownerOptionRefundRejectReasonText(rejectReason: string): string {
  return `거절 사유: ${rejectReason}`;
}

/**
 * 방문 완료 창에서 체크를 풀어 둘 옵션: 답을 기다리는(pending) 신청에 든 옵션(손님이 고른 옵션 순서대로).
 * 신청이 없거나 답을 기다리지 않으면 빈 목록
 */
export function pendingRequestOptionIds(
  request: Pick<OwnerOptionRefundRequestView, 'status' | 'options'> | null,
  options: readonly { id: string }[],
): string[] {
  if (!request || request.status !== 'pending') return [];
  const requested = new Set(
    request.options.filter((option) => option.result === null).map((option) => option.id),
  );
  return options.filter((option) => requested.has(option.id)).map((option) => option.id);
}

/** 방문 완료 창: 손님이 신청한 옵션 중 다시 체크한(서비스했다고 한) 옵션. 하나라도 있으면 거절 사유가 필요하다 */
export function visitRejectedOptionIds(
  requestedIds: readonly string[],
  skippedOptionIds: readonly string[],
): string[] {
  return requestedIds.filter((id) => !skippedOptionIds.includes(id));
}

/**
 * 방문 완료·노쇼로 처리하기 직전에 다시 읽은 신청(latestIds)이 창에 보이던 신청(shownIds)과 다르면, 새로 신청한 옵션의 체크를 푼
 * 목록을 준다(원장님이 푼 체크는 그대로, 손님이 고른 옵션 순서). 같으면 null이고 그대로 처리한다. 창을 연 뒤 온 신청을 모르고
 * 처리하지 않게 하려는 것이다(#1034 원-20)
 */
export function skippedAfterRecheck(
  options: readonly { id: string }[],
  skippedOptionIds: readonly string[],
  shownIds: readonly string[],
  latestIds: readonly string[],
): string[] | null {
  const added = latestIds.filter((id) => !shownIds.includes(id));
  if (added.length === 0 && shownIds.every((id) => latestIds.includes(id))) return null;
  const next = new Set([...skippedOptionIds, ...added]);
  return options.filter((option) => next.has(option.id)).map((option) => option.id);
}

/** 거절 사유가 필요한데 비었거나 너무 길면 false(서버도 다시 본다: REASON_REQUIRED·INVALID_INPUT) */
export function rejectReasonFilled(needsReason: boolean, reason: string): boolean {
  if (reason.length > OPTION_REFUND_REJECT_REASON_LIMIT) return false;
  return !needsReason || reason.trim().length > 0;
}

/** 예약 상세 카드가 보여 줄 것 */
export type OptionRefundCardMode =
  'answerInVisit' | 'answer' | 'adminReview' | 'answered' | 'closed';

/**
 * 답을 기다리는 신청은 방문 처리 전이면 방문 완료 창에서, 방문 처리 뒤면 이 카드에서 답한다.
 * 노쇼로 처리했으면 서버가 운영자 확인으로 넘기고, 취소됐으면 닫는다(그 사이 화면이 늦어도 답하기를 열지 않는다)
 */
export function optionRefundCardMode(
  status: OptionRefundRequestStatus,
  view: ReservationView,
): OptionRefundCardMode {
  if (status === 'answered') return 'answered';
  if (status === 'closed') return 'closed';
  if (status === 'admin_review') return 'adminReview';
  if (view === 'visited') return 'answer';
  if (view === 'noShow') return 'adminReview';
  if (view === 'cancelled') return 'closed';
  return 'answerInVisit';
}

export type OptionRefundChoice = 'refund' | 'reject';

/** 카드에서 고른 답. 옵션마다 아직 고르지 않았으면 그 옵션은 choices에 없다 */
export function optionRefundAnswer(
  options: readonly { id: string; amount: number }[],
  choices: Readonly<Record<string, OptionRefundChoice>>,
): {
  /** 모든 옵션을 골랐는지(🟡 처음에는 아무것도 골라져 있지 않다: 실수로 모두 돌려주지 않게) */
  complete: boolean;
  /** respondOptionRefund에 넘길 돌려줄 옵션 id(신청한 순서) */
  refundOptionIds: string[];
  rejectedCount: number;
  /** 돌려줄 옵션 정가의 합. 쿠폰을 썼으면 낸 돈까지만 돌려주므로 실제 환불은 서버가 정한다 */
  refundAmount: number;
} {
  const refunded = options.filter((option) => choices[option.id] === 'refund');
  return {
    complete: options.every((option) => choices[option.id] !== undefined),
    refundOptionIds: refunded.map((option) => option.id),
    rejectedCount: options.filter((option) => choices[option.id] === 'reject').length,
    refundAmount: refunded.reduce((sum, option) => sum + option.amount, 0),
  };
}

/** 고른 답을 한 줄로. 다 고르지 않았으면 null */
export function optionRefundAnswerSummary(
  answer: ReturnType<typeof optionRefundAnswer>,
): string | null {
  if (!answer.complete) return null;
  const refundCount = answer.refundOptionIds.length;
  if (refundCount === 0) return `옵션 ${answer.rejectedCount}개를 모두 거절해요.`;
  const refund = `옵션 ${refundCount}개(${formatWon(answer.refundAmount)})를 돌려주고`;
  return answer.rejectedCount === 0
    ? `${refund} 거절하는 옵션은 없어요.`
    : `${refund} ${answer.rejectedCount}개는 거절해요.`;
}

/**
 * 결제 점검(A-117) 중 [답하기]를 잠글 때 그 자리 문구(#920, 받지 않은 옵션 환불의 [환불]). 돌려주는 옵션이 하나라도 있으면
 * 환불이 따라서 막고, 모두 거절하는 답은 받는다. 점검 문구는 서버 화면이 getPaymentPauseLabel로 읽어 넘긴다
 */
export function optionRefundPauseNote(input: {
  refundCount: number;
  paymentPause: string | null;
}): string | null {
  return input.refundCount > 0 ? input.paymentPause : null;
}

/** 답하지 못했을 때 화면을 새로 받아 지금 상태(답함·운영자 확인·방문 처리 전)를 보여 줄 코드 */
export function optionRefundFailShowsNewState(code: string): boolean {
  const codes: OptionRefundRequestErrorCode[] = ['NOT_PENDING', 'VISIT_NOT_RECORDED'];
  return (codes as string[]).includes(code);
}
