// 운영자 옵션 환불 신청 화면(S-111 ③ 4번, #825)의 이름표와 주소. 목록·첫 화면 카드·예약 상세가 같이 쓴다.

import type { OptionRefundItemResult, OptionRefundRequestStatus } from '@/db/schema/refunds';
import { OPTION_REFUND_ANSWER_HOURS } from '@/server/policy/refund';

/** 운영자 확인으로 넘어온 신청 목록. 이의제기처럼 처리해서(12/10) '이의제기·신고·문의'의 둘째 탭에 둔다(#1075) */
export const OPTION_REFUNDS_PATH = '/admin/disputes/option-refunds';

/** 신청 목록 주소. 기본값(검색어 없음, 1쪽)은 주소에 넣지 않는다 */
export function optionRefundsHref(input: { query?: string; page?: number } = {}): string {
  const params = new URLSearchParams();
  if (input.query) params.set('q', input.query);
  if (input.page && input.page > 1) params.set('page', String(input.page));
  const search = params.toString();
  return search ? `${OPTION_REFUNDS_PATH}?${search}` : OPTION_REFUNDS_PATH;
}

/** 예약 상세의 '옵션 환불 신청' 칸 */
export const OPTION_REFUND_SECTION_ID = 'option-refund';

export function optionRefundDetailHref(reservationId: string): string {
  return `/admin/reservations/${reservationId}#${OPTION_REFUND_SECTION_ID}`;
}

/** 상태 배지(#587): 운영자가 답할 것은 주황, 끝난 것은 회색, 닫힌 것은 흐린 회색 테두리 */
export const OPTION_REFUND_STATUS_BADGES: Record<
  OptionRefundRequestStatus,
  { label: string; variant: 'soft' | 'warning' | 'muted' | 'faded' }
> = {
  pending: { label: '원장님 답 기다림', variant: 'soft' },
  admin_review: { label: '운영자 확인', variant: 'warning' },
  answered: { label: '답함', variant: 'muted' },
  closed: { label: '닫힘', variant: 'faded' },
};

export const OPTION_REFUND_RESULT_LABELS: Record<OptionRefundItemResult, string> = {
  refunded: '돌려줌',
  rejected: '거절',
};

/**
 * 운영자 확인으로 넘어온 이유. 답 기한 전에 넘어왔으면 노쇼로 처리된 것이고, 아니면 24시간 안에 답하지 않은 것이다.
 * 넘기는 작업(5분마다)이 돌기 전이면 escalatedAt이 비어 있고, 답 기한이 지난 것이다.
 * 답 기한 전에 운영자가 방문 완료 창에서 바로 답한 신청은 넘어온 적이 없어서(넘긴 시각 = 답한 시각) null
 */
export function escalationReason(request: {
  escalatedAt: Date | null;
  answerDueAt: Date;
  answeredAt: Date | null;
}): string | null {
  const { escalatedAt, answerDueAt, answeredAt } = request;
  if (!escalatedAt || escalatedAt.getTime() >= answerDueAt.getTime()) {
    return `${OPTION_REFUND_ANSWER_HOURS}시간 안에 답하지 않음`;
  }
  return answeredAt?.getTime() === escalatedAt.getTime() ? null : '노쇼로 처리됨';
}
