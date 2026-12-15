// 운영자 예약 상세의 '옵션 환불 신청' 칸에 무엇을 보여줄지(S-111 ③ 4번, #825). 화면 코드에서만 쓴다.
// 대신 답할 수 있는지는 서버 함수(answerOptionRefundAsAdmin)와 같은 규칙(adminOptionRefundBlockReason)이다.

import {
  adminOptionRefundBlockReason,
  canRefundOptions,
  isOpenOptionRefund,
} from '@/server/refunds/option-refund-request-rules';
import type {
  OptionRefundRequestRow,
  OptionRefundRequestTargetRow,
} from '@/server/refunds/option-refund-request-store';
import type { OptionRefundRequestStatus } from '@/server/refunds/option-refund-request-types';
import { toOptionRefundView } from '@/server/refunds/option-refund-request-view';

import {
  escalationReason,
  OPTION_REFUND_RESULT_LABELS,
  OPTION_REFUND_STATUS_BADGES,
} from '../../disputes/option-refunds/format';

/** 신청한 옵션 한 줄 */
export type OptionRefundLine = {
  id: string;
  name: string;
  amount: number;
  /** 신청한 뒤 방문 처리 때 이미 돌려준 옵션이다. 답할 때 고르지 않고 다시 돌려주지 않는다 */
  alreadyRefunded: boolean;
  /** 돌려줌·거절. 아직 답하지 않았으면 null */
  resultLabel: string | null;
};

export type OptionRefundPanel = {
  requestId: string;
  status: OptionRefundRequestStatus;
  badge: (typeof OPTION_REFUND_STATUS_BADGES)[OptionRefundRequestStatus];
  requestedAt: Date;
  /** 원장님 답 기한. 원장님 답을 기다릴 때만 보여 준다 */
  answerDueAt: Date;
  /** 운영자 확인으로 넘어온 이유. 넘어오지 않았으면 null */
  escalation: string | null;
  lines: OptionRefundLine[];
  rejectReason: string | null;
  answeredAt: Date | null;
  answeredByAdmin: boolean;
  /** 대신 답하기: 답할 수 있음(answerable, 노쇼면 canRefund가 false), 방문·노쇼 처리 먼저(visit_first), 답할 것 없음(null) */
  action: { kind: 'answerable'; canRefund: boolean } | { kind: 'visit_first' } | null;
};

/** 그 예약의 신청 전부. 최근에 신청한 것부터 */
export function optionRefundPanels(
  requests: readonly OptionRefundRequestRow[],
  target: OptionRefundRequestTargetRow,
  now: Date,
): OptionRefundPanel[] {
  const refunded = new Set(target.refundedOptionIds);
  return requests.map((request) => {
    const view = toOptionRefundView(request, target, now);
    const blocked = adminOptionRefundBlockReason(target, request, now);
    return {
      requestId: request.id,
      status: view.status,
      badge: OPTION_REFUND_STATUS_BADGES[view.status],
      requestedAt: request.requestedAt,
      answerDueAt: request.answerDueAt,
      escalation:
        view.status === 'admin_review' || request.escalatedAt ? escalationReason(request) : null,
      lines: view.options.map((option) => ({
        id: option.id,
        name: option.name,
        amount: option.amount,
        alreadyRefunded: option.result === null && refunded.has(option.id),
        resultLabel: option.result && OPTION_REFUND_RESULT_LABELS[option.result],
      })),
      rejectReason: request.rejectReason,
      answeredAt: request.answeredAt,
      answeredByAdmin: request.answeredByAdmin,
      action:
        blocked === null
          ? { kind: 'answerable', canRefund: canRefundOptions(target) }
          : blocked === 'VISIT_NOT_RECORDED'
            ? { kind: 'visit_first' }
            : null,
    };
  });
}

/** 답을 기다리는(원장님 답 기다림·운영자 확인) 신청의 옵션 id. 방문 완료 창에서 체크를 풀어 둔다. 신청이 없으면 빈 목록 */
export function openRequestOptionIds(panels: readonly OptionRefundPanel[]): string[] {
  const open = panels.find((panel) => isOpenOptionRefund(panel.status));
  return open ? open.lines.map((line) => line.id) : [];
}
