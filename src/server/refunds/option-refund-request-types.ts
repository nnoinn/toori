// 받지 않은 옵션 환불 신청(S-111 ③, #825)이 주고받는 값. 시각은 ISO 문자열이다. 화면과 서버 어디서나 가져올 수 있다.
// 손님 내 예약 상세(정찬형)는 getOptionRefundStatus·requestOptionRefund, 원장님 예약 상세·방문 완료 창(정민석)은 getOptionRefundRequest·respondOptionRefund를 쓴다.

import type { OptionRefundItemResult, OptionRefundRequestStatus } from '@/db/schema/refunds';

export type { OptionRefundItemResult, OptionRefundRequestStatus };

/**
 * 지금 신청할 수 없는 이유(먼저 걸리는 것 하나).
 * NOT_ALLOWED: 취소·무효·노쇼 예약, NOT_STARTED: 서비스 시작 전, DEADLINE_PASSED: 신청 기한(이의제기 접수 기한과 같다)이 지남,
 * REQUEST_PENDING: 답을 기다리는 신청이 있음(원장님 답 기다림·운영자 확인), NO_OPTIONS: 신청할 옵션이 없음(고른 옵션이 없거나 모두 돌려줬거나 거절됨)
 */
export const OPTION_REFUND_BLOCK_REASONS = [
  'NOT_ALLOWED',
  'NOT_STARTED',
  'DEADLINE_PASSED',
  'REQUEST_PENDING',
  'NO_OPTIONS',
] as const;
export type OptionRefundBlockReason = (typeof OPTION_REFUND_BLOCK_REASONS)[number];

/** 손님이 고른 옵션 하나(주문에 복사된 이름·금액, 할인 없는 정가) */
export type OptionRefundOption = { id: string; name: string; amount: number };

/**
 * 신청 한 건. status는 지금 기준이다: 원장님 답 기한이 지났는데 아직 넘기는 작업이 돌기 전이면 admin_review로 보여 준다.
 * pending: 원장님 답을 기다림, admin_review: 운영자 확인, answered: 답함(옵션마다 result), closed: 예약이 무효·합의 후 취소로 끝나 닫힘
 */
export type OptionRefundRequestView = {
  id: string;
  requestedAt: string;
  answerDueAt: string;
  status: OptionRefundRequestStatus;
  /** 신청한 옵션(주문에 복사된 순서). result는 답하기 전이면 null */
  options: (OptionRefundOption & { result: OptionRefundItemResult | null })[];
  /** 거절한 옵션이 있을 때 사유. 없으면 null */
  rejectReason: string | null;
  answeredAt: string | null;
};

/** getOptionRefundStatus 결과(손님 내 예약 상세) */
export type OptionRefundStatusView = {
  /** [옵션 환불 신청]을 열지 */
  canRequest: boolean;
  /** 신청할 수 없으면 그 이유, 할 수 있으면 null */
  blockedReason: OptionRefundBlockReason | null;
  /** 신청 기한(이의제기 접수 기한과 같다). 방문·노쇼 처리 전이면 아직 정해지지 않아 null */
  deadlineAt: string | null;
  /** 지금 신청할 수 있는 옵션(주문에 복사된 순서). 돌려준 옵션·거절된 옵션·답을 기다리는 신청에 든 옵션은 뺀다 */
  requestableOptions: OptionRefundOption[];
  /** 가장 최근 신청. 신청한 적 없으면 null */
  latest: OptionRefundRequestView | null;
  serverNow: string;
};

/** getOptionRefundRequest 결과(원장님). 운영자가 대신 답했으면 answeredByAdmin이 true */
export type OwnerOptionRefundRequestView = OptionRefundRequestView & { answeredByAdmin: boolean };

/** requestOptionRefund 결과 */
export type RequestedOptionRefund = { requestId: string; answerDueAt: string };

/** respondOptionRefund 결과(원장님 답). refundAmount는 돌려줄 금액이고, 포트원 환불이 끝나면 손님에게 알림이 간다 */
export type AnsweredOptionRefund = {
  refundAmount: number;
  /** 돌려주는 옵션 이름(주문에 복사된 순서) */
  refundedOptionNames: string[];
  /** 거절한 옵션 이름(같은 순서) */
  rejectedOptionNames: string[];
};
