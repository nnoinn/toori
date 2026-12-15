// 받지 않은 옵션 환불 신청(S-111 ③, #825)의 규칙. 계산만 하고 화면과 서버 어디서나 가져올 수 있다.
// 손님은 서비스 시작 뒤부터 이의제기 접수 기한(C-507) 안에 고른 옵션 중 받지 않은 것을 신청한다(🟡 12/10 확정).
// 돌려준 옵션(reservations.skipped_option_ids)과 거절된 옵션은 다시 신청할 수 없다(🟡 1번, 12/13 nnoinn).
// 답을 기다리는 신청은 예약 하나에 하나다. 원장님 답 기한(24시간)이 지나면 운영자 확인이다.

import type { ReservationStatus, VisitResult } from '@/db/schema/payments';
import type { ExtraOption } from '@/db/schema/shops';
import { disputeDeadline } from '@/server/disputes/rules';
import { OPTION_REFUND_ANSWER_HOURS } from '@/server/policy/refund';

import type {
  OptionRefundBlockReason,
  OptionRefundOption,
  OptionRefundRequestStatus,
} from './option-refund-request-types';

const HOUR_MS = 60 * 60 * 1000;

/** 신청 규칙에 필요한 예약 값 */
export type OptionRefundRequestTarget = {
  status: ReservationStatus;
  visitResult: VisitResult | null;
  startAt: Date;
  visitRecordedAt: Date | null;
  cancelledAt: Date | null;
  voidedAt: Date | null;
  /** 손님이 고른 옵션 줄(orders.extra_options, 주문에 복사된 순서) */
  orderOptions: readonly ExtraOption[];
  /** 이미 돌려준 옵션(방문 처리 때 뺀 것과 신청으로 돌려준 것, reservations.skipped_option_ids) */
  refundedOptionIds: readonly string[];
};

/** 신청할 수 있는 옵션을 가리는 데 필요한 지난 신청 값 */
export type OptionRefundHistory = {
  /** 지난 신청에서 거절된 옵션 */
  rejectedOptionIds: readonly string[];
  /** 답을 기다리는 신청(원장님 답 기다림·운영자 확인)에 든 옵션. 없으면 빈 배열 */
  openOptionIds: readonly string[];
  /** 답을 기다리는 신청이 있는지 */
  hasOpenRequest: boolean;
};

/** 지난 신청(저장된 상태와 옵션마다 결과)에서 신청 규칙에 쓰는 값을 뽑는다 */
export function optionRefundHistory(
  requests: readonly {
    status: OptionRefundRequestStatus;
    items: readonly { optionId: string; result: string | null }[];
  }[],
): OptionRefundHistory {
  const open = requests.filter((request) => isOpenOptionRefund(request.status));
  return {
    rejectedOptionIds: requests.flatMap((request) =>
      request.items.filter((item) => item.result === 'rejected').map((item) => item.optionId),
    ),
    openOptionIds: open.flatMap((request) => request.items.map((item) => item.optionId)),
    hasOpenRequest: open.length > 0,
  };
}

/** 신청 기한: 이의제기 접수 기한과 같다(시작·방문·노쇼 처리 중 늦은 때부터 영업일 48시간). 방문·노쇼 처리 전이면 null */
export function optionRefundDeadline(target: OptionRefundRequestTarget): Date | null {
  return disputeDeadline(target);
}

/** 원장님 답 기한 = 신청 시각 + 24시간(정책값) */
export function optionRefundAnswerDueAt(requestedAt: Date): Date {
  return new Date(requestedAt.getTime() + OPTION_REFUND_ANSWER_HOURS * HOUR_MS);
}

/** 지금 신청할 수 있는 옵션(주문에 복사된 순서). 돌려준 옵션·거절된 옵션·답을 기다리는 신청에 든 옵션은 뺀다 */
export function requestableOptions(
  target: Pick<OptionRefundRequestTarget, 'orderOptions' | 'refundedOptionIds'>,
  history: Pick<OptionRefundHistory, 'rejectedOptionIds' | 'openOptionIds'>,
): OptionRefundOption[] {
  const taken = new Set([
    ...target.refundedOptionIds,
    ...history.rejectedOptionIds,
    ...history.openOptionIds,
  ]);
  return target.orderOptions
    .filter((option) => !taken.has(option.id))
    .map(({ id, name, amount }) => ({ id, name, amount }));
}

/**
 * 지금 신청할 수 없는 이유. 신청할 수 있으면 null. 먼저 걸리는 것 하나를 준다:
 * 취소·무효·노쇼 → 고른 옵션이 아예 없음(NO_OPTIONS, 화면이 칸을 그리지 않게 시작 전보다 먼저) → 시작 전 → 기한 지남(같은 시각 포함)
 * → 답을 기다리는 신청 있음 → 남은 옵션 없음(모두 돌려줬거나 거절됨)
 */
export function optionRefundBlockReason(
  target: OptionRefundRequestTarget,
  history: OptionRefundHistory,
  now: Date,
): OptionRefundBlockReason | null {
  if (target.status === 'cancelled' || target.voidedAt || target.visitResult === 'no_show') {
    return 'NOT_ALLOWED';
  }
  if (target.orderOptions.length === 0) return 'NO_OPTIONS';
  if (now.getTime() < target.startAt.getTime()) return 'NOT_STARTED';
  const deadline = optionRefundDeadline(target);
  // 이의제기 접수(disputeBlockReason)와 같이 기한과 같은 시각부터 막는다
  if (deadline && now.getTime() >= deadline.getTime()) return 'DEADLINE_PASSED';
  if (history.hasOpenRequest) return 'REQUEST_PENDING';
  if (requestableOptions(target, history).length === 0) return 'NO_OPTIONS';
  return null;
}

/**
 * 손님이 고른 신청 옵션을 확인한다. 하나 이상이고, 같은 id가 두 번 없고, 모두 지금 신청할 수 있는 옵션이면
 * 주문에 복사된 순서로 돌려주고, 아니면 null(INVALID_OPTIONS)
 */
export function pickRequestOptions(
  requestable: readonly OptionRefundOption[],
  optionIds: readonly string[],
): OptionRefundOption[] | null {
  const wanted = new Set(optionIds);
  if (wanted.size === 0 || wanted.size !== optionIds.length) return null;
  const picked = requestable.filter((option) => wanted.has(option.id));
  return picked.length === wanted.size ? picked : null;
}

/**
 * 저장된 신청 상태를 지금 기준으로 본다. 원장님 답 기한이 지난 '답 기다림'은 넘기는 작업(5분마다)이 돌기 전이라도
 * 운영자 확인으로 본다(원장님은 더 답할 수 없다)
 */
export function currentOptionRefundStatus(
  request: { status: OptionRefundRequestStatus; answerDueAt: Date },
  now: Date,
): OptionRefundRequestStatus {
  if (request.status === 'pending' && now.getTime() >= request.answerDueAt.getTime()) {
    return 'admin_review';
  }
  return request.status;
}

/** 답을 기다리는 신청인지(원장님 답 기다림·운영자 확인). 예약 하나에 하나만 있을 수 있다 */
export function isOpenOptionRefund(status: OptionRefundRequestStatus): boolean {
  return status === 'pending' || status === 'admin_review';
}
