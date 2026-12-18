// 방문·노쇼 처리 결과 모양 (연결 #11, #130). 화면과 서버 어디서나 가져올 수 있다.

import type { VisitResult } from '@/db/schema';

export type { VisitResult };

export type RecordedVisit = {
  reservationId: string;
  visitResult: VisitResult;
  /** 처리 시각(서버 시각, ISO 문자열) */
  recordedAt: string;
  /** 하지 않았다고 뺀 옵션 이름(S-111 ②). 빼지 않았으면 빈 목록 */
  skippedOptionNames: string[];
  /** 답을 기다리던 옵션 환불 신청에 같이 답했으면 그 결과(S-111 ③). 없으면 넣지 않는다 */
  optionRefund?: VisitOptionRefundAnswer;
};

/**
 * 방문 처리 때 답한 옵션 환불 신청(S-111 ③). 원장님이나 운영자가 방문 처리 창에서 처리했고 답을 기다리는 신청이 있을 때만 있다.
 * 방문 완료면 신청한 옵션 중 뺀 것은 돌려주고 다시 체크한 것은 거절했고, 노쇼면 운영자 확인으로 넘겼다(escalated)
 */
export type VisitOptionRefundAnswer = {
  requestId: string;
  escalated: boolean;
  /** 돌려주는 옵션 이름(주문에 복사된 순서). 금액은 방문 처리 때 뺀 옵션과 같이 돌려준다 */
  refundedOptionNames: string[];
  /** 거절한 옵션 이름 */
  rejectedOptionNames: string[];
  /** 거절한 옵션이 있을 때 손님 이의제기 기한(ISO 문자열). 없으면 null */
  disputeDeadlineAt: string | null;
};
