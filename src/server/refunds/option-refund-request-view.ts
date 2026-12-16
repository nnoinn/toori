// 저장된 옵션 환불 신청(S-111 ③, #825)을 화면 모양으로 바꾼다. 손님·원장님 서버 함수와 운영자 예약 상세가 같이 쓴다. 계산만 한다.

import { currentOptionRefundStatus } from './option-refund-request-rules';
import type {
  OptionRefundRequestRow,
  OptionRefundRequestTargetRow,
} from './option-refund-request-store';
import type { OptionRefundRequestView } from './option-refund-request-types';

/** 저장된 신청을 화면 모양으로. 옵션 이름·금액은 주문에 복사된 줄에서 가져오고 주문 순서로 둔다 */
export function toOptionRefundView(
  request: OptionRefundRequestRow,
  target: OptionRefundRequestTargetRow,
  now: Date,
): OptionRefundRequestView {
  const results = new Map(request.items.map((item) => [item.optionId, item.result]));
  return {
    id: request.id,
    requestedAt: request.requestedAt.toISOString(),
    answerDueAt: request.answerDueAt.toISOString(),
    status: currentOptionRefundStatus(request, now),
    options: target.orderOptions
      .filter((option) => results.has(option.id))
      .map((option) => ({
        id: option.id,
        name: option.name,
        amount: option.amount,
        result: results.get(option.id) ?? null,
      })),
    rejectReason: request.rejectReason,
    answeredAt: request.answeredAt?.toISOString() ?? null,
  };
}
