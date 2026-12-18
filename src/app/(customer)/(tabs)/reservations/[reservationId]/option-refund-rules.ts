// 내 예약 상세의 받지 않은 옵션 환불 신청 칸(S-111 ③, #825)에 무엇을 보일지 정한다. 화면과 테스트가 같이 쓴다.
// 서버(getOptionRefundStatus)가 준 값만 보고, 시각은 비교하지 않는다(답 기한이 지난 기다림은 서버가 운영자 확인으로 준다).
//
// - 신청한 적 없고 지금 신청할 수 없으면(옵션 없음, 시작 전, 기한 지남, 취소·무효·노쇼) 칸을 그리지 않는다
// - 가장 최근 신청: 상태 배지(원장님 확인 중·투리 확인 중·닫힘), 신청한 옵션(답을 받았으면 옵션마다 돌려줌·거절), 안내
// - 거절된 옵션이 있으면 사유와 "다시 신청할 수 없어요"를 보이고, 이의제기를 받을 수 있을 때만 아래 이의제기 칸으로 이어 준다(12/11·12/13)
// - 지금 신청할 수 있으면 기한 안내와 [옵션 환불 신청](고를 수 있는 옵션은 서버가 준 것만)

import type { DisputeState } from '@/server/disputes/types';
import type {
  OptionRefundItemResult,
  OptionRefundOption,
  OptionRefundStatusView,
} from '@/server/refunds/option-refund-request-types';

import {
  OPTION_REFUND_ADMIN_REVIEW,
  OPTION_REFUND_CLOSED,
  OPTION_REFUND_DISPUTE_BELOW,
  OPTION_REFUND_REFUNDED_NOTE,
  OPTION_REFUND_REJECTED_NOTE,
  OPTION_REFUND_RESULT_LABELS,
  OPTION_REFUND_STATUS_BADGES,
  optionRefundAskText,
  optionRefundMoreText,
  optionRefundPendingText,
  optionRefundRejectReasonText,
  optionRefundRequestedText,
} from './option-refund-texts';

export type OptionRefundLine = OptionRefundOption & {
  /** 답을 받은 옵션의 결과. 답하기 전이거나 닫힌 신청이면 null */
  result: { kind: OptionRefundItemResult; label: string } | null;
};

/** 칸에 그릴 것. 문구는 모두 여기서 정하고 화면은 그대로 그린다 */
export type OptionRefundCardView = {
  /** 가장 최근 신청. 신청한 적 없으면 null */
  latest: null | {
    /** 상태 배지. 답을 받았으면 null(옵션마다 결과). closed면 끝난 것이라 회색으로 그린다 */
    badge: { label: string; closed: boolean } | null;
    requestedText: string;
    /** 신청한 옵션(주문에 복사된 순서) */
    lines: OptionRefundLine[];
    /** 기다림·운영자 확인·닫힘 안내. 답을 받았으면 null */
    statusText: string | null;
    /** 돌려주는 옵션이 있을 때 금액을 어디서 보는지 */
    refundedNote: string | null;
    /** 거절된 옵션이 있을 때 사유(원장님이 적은 그대로) */
    rejectReasonText: string | null;
    /** 거절된 옵션이 있을 때 다시 신청할 수 없다는 안내(이의제기를 받을 수 있으면 아래 이의제기로 이어 준다) */
    rejectedNote: string | null;
  };
  /** 지금 신청할 수 있으면 기한 안내와 고를 수 있는 옵션. 할 수 없으면 null */
  request: null | { text: string; options: OptionRefundOption[] };
};

/**
 * 서버 값 → 칸. 그릴 것이 없으면 null.
 * disputeState는 같은 화면의 이의제기 칸 상태(getDisputeStatus)다. 못 읽었으면 null이고 이의제기로 이어 주지 않는다
 */
export function optionRefundCardView(
  status: OptionRefundStatusView,
  disputeState: DisputeState | null,
): OptionRefundCardView | null {
  const latest = status.latest;
  const request =
    status.canRequest && status.requestableOptions.length > 0
      ? {
          text: latest
            ? optionRefundMoreText(status.deadlineAt)
            : optionRefundAskText(status.deadlineAt),
          options: status.requestableOptions,
        }
      : null;
  if (!latest && !request) return null;
  if (!latest) return { latest: null, request };

  const answered = latest.status === 'answered';
  const lines: OptionRefundLine[] = latest.options.map(({ id, name, amount, result }) => ({
    id,
    name,
    amount,
    // 닫힌 신청은 결과가 없다. 답한 신청만 결과를 붙인다
    result:
      answered && result ? { kind: result, label: OPTION_REFUND_RESULT_LABELS[result] } : null,
  }));
  const refunded = lines.some((line) => line.result?.kind === 'refunded');
  const rejected = lines.some((line) => line.result?.kind === 'rejected');
  const badge = OPTION_REFUND_STATUS_BADGES[latest.status];

  return {
    latest: {
      badge: badge ? { label: badge, closed: latest.status === 'closed' } : null,
      requestedText: optionRefundRequestedText(latest.requestedAt),
      lines,
      statusText:
        latest.status === 'pending'
          ? optionRefundPendingText(latest.answerDueAt)
          : latest.status === 'admin_review'
            ? OPTION_REFUND_ADMIN_REVIEW
            : latest.status === 'closed'
              ? OPTION_REFUND_CLOSED
              : null,
      refundedNote: refunded ? OPTION_REFUND_REFUNDED_NOTE : null,
      rejectReasonText:
        rejected && latest.rejectReason ? optionRefundRejectReasonText(latest.rejectReason) : null,
      rejectedNote: rejected
        ? disputeState === 'open'
          ? `${OPTION_REFUND_REJECTED_NOTE} ${OPTION_REFUND_DISPUTE_BELOW}`
          : OPTION_REFUND_REJECTED_NOTE
        : null,
    },
    request,
  };
}

/**
 * 고르는 창에서 옵션 하나를 켜고 끈다. 고른 옵션은 늘 서버가 준 순서(주문에 복사된 순서)로 두고,
 * 고를 수 있는 옵션이 아닌 id는 버린다(창을 연 사이 목록이 바뀌어도 서버가 다시 확인한다)
 */
export function toggleRequestOption(
  options: readonly OptionRefundOption[],
  selectedIds: readonly string[],
  optionId: string,
  checked: boolean,
): string[] {
  const next = new Set(selectedIds);
  if (checked) next.add(optionId);
  else next.delete(optionId);
  return options.filter((option) => next.has(option.id)).map((option) => option.id);
}
