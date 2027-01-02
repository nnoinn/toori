// 예약·결제 함수의 실패 코드와 화면 문구 (연결 #8, #121). 화면은 error.message를 그대로 보여주고, 코드로 다음 행동을 고른다.
// 화면과 서버 어디서나 가져올 수 있다.

import type { ResultError } from '@/lib/result';
import { MIN_PAYMENT_AMOUNT } from '@/server/policy/owner-fault';
import { HOLD_MINUTES } from '@/server/policy/slot-time';

const REFUNDED = '결제한 금액은 모두 환불돼요';
const WILL_REFUND = '결제는 곧 취소되고 모두 환불돼요';

export const PAYMENT_ERRORS = {
  INVALID_INPUT: '입력한 내용을 다시 확인해 주세요',
  /** 판매됨·마감·시작 지남·게시 전·없는 매물 */
  SLOT_NOT_AVAILABLE: '지금은 예약할 수 없는 매물이에요',
  HELD_BY_OTHER: '다른 고객이 결제 중이에요. 잠시 후 다시 확인해 주세요',
  /**
   * 시간대 매물(#308): 고른 시작 시각이 그 사이 찼다(다른 고객이 골랐거나 원장님이 부분 마감 S-210으로 막음).
   * 둘 다 맞게 '찼어요'로 쓴다(#707 정찬형). 화면은 시간대 상세(getSlotWindow)를 다시 불러온다
   */
  TIME_TAKEN: '그 시간은 방금 찼어요. 다른 시각을 골라 주세요',
  ALREADY_HOLDING:
    '결제 중인 다른 매물이 있어요. 그 매물을 결제하거나 취소한 뒤 다시 시도해 주세요',
  NEW_CUSTOMER_ONLY: '이 샵을 처음 이용하는 고객만 예약할 수 있는 매물이에요',
  CONSENT_REQUIRED: '필수 항목에 모두 동의해 주세요',
  /** 이 매물을 홀딩한 적이 없거나 이미 풀었다 */
  NOT_HOLDER: '결제할 수 있는 상태가 아니에요. 매물 화면에서 예약하기를 다시 눌러 주세요',
  HOLD_EXPIRED: `결제 가능 시간(${HOLD_MINUTES}분)이 지났어요. 매물 화면에서 다시 예약해 주세요`,
  PHONE_REQUIRED: '예약하려면 휴대폰 번호를 먼저 입력해 주세요',
  /** 적은 예약자(#1248)의 이름이나 번호를 쓸 수 없다(빈 이름, 30자 넘음, 휴대폰 번호 모양이 아님). 화면은 예약자 칸을 다시 적게 한다 */
  INVALID_BOOKER: '예약자 이름과 휴대폰 번호를 다시 확인해 주세요',
  PAYMENT_UNAVAILABLE: '결제를 준비하지 못했어요. 잠시 후 다시 시도해 주세요',
  PAYMENT_CANCELLED: '결제가 취소됐어요',
  PAYMENT_FAILED: '결제하지 못했어요. 다시 시도해 주세요',
  PAYMENT_NOT_FOUND: '결제 정보를 찾을 수 없어요',
  /** 결제사가 아직 처리 중(W11 ②에서 더함). 잠시 뒤 다시 부르면 된다 */
  PAYMENT_PENDING: '결제를 확인하고 있어요. 잠시 후 다시 확인해 주세요',
  /** 포트원에 결제 결과를 물어보지 못함(W11 ②에서 더함). 새로고침하면 다시 확인한다 */
  PAYMENT_CHECK_UNAVAILABLE: '결제 결과를 확인하지 못했어요. 잠시 후 새로고침해 주세요',
  /** 쿠폰(C-407, #300). 화면은 쿠폰 목록을 다시 불러오고 '쓰지 않음'으로 돌린다 */
  COUPON_NOT_FOUND: '쿠폰을 찾을 수 없어요',
  COUPON_EXPIRED: '기한이 지난 쿠폰이에요. 다른 쿠폰을 골라 주세요',
  COUPON_USED: '이미 사용한 쿠폰이에요',
  COUPON_NOT_APPLICABLE: `이 매물에는 쿠폰을 쓸 수 없어요(쿠폰을 빼면 결제 금액이 ${MIN_PAYMENT_AMOUNT}원보다 작아져요)`,
  /**
   * 추가 요금 옵션(S-111 ②, #659): 매물에 없는 옵션, 같은 옵션 두 번, 같은 묶음(하나만 고르기)에서 둘 이상.
   * 그 사이 원장님이 매물 옵션을 고쳤을 수 있어서 화면은 고른 옵션을 비우고 getMyHold를 다시 불러온다(쿠폰은 그대로)
   */
  INVALID_OPTIONS: '옵션을 다시 골라 주세요',
} as const;

/**
 * 결제는 됐지만 예약을 확정할 수 없는데 포트원 취소를 아직 끝내지 못했을 때(C-406, autoCancelled: false).
 * 주문은 결제 확인(paid)으로 남고 다시 시도한다. confirmPayment만 돌려준다. 취소가 끝나면 AUTO_CANCEL_ERRORS
 */
export const UNCONFIRMED_ERRORS = {
  HOLD_EXPIRED: `결제 가능 시간(${HOLD_MINUTES}분)이 지나서 예약을 확정하지 못했어요. ${WILL_REFUND}`,
  AMOUNT_MISMATCH: `결제 금액이 달라서 예약을 확정하지 못했어요. ${WILL_REFUND}`,
  SLOT_SOLD: `그 사이 매물이 판매되어 예약을 확정하지 못했어요. ${WILL_REFUND}`,
  /** 결제한 것을 서비스가 시작한 뒤에야 알았다(웹훅이 오지 않고 손님도 돌아오지 않음, #1088) */
  SLOT_STARTED: `서비스가 이미 시작해서 예약을 확정하지 못했어요. ${WILL_REFUND}`,
  /** 같은 고객이 두 탭에서 결제한 두 번째(#1052). 앞 예약은 그대로다 */
  ALREADY_RESERVED: `이미 예약한 매물이라 이번 결제로는 예약하지 않았어요. ${WILL_REFUND}`,
} as const;

/** 결제는 됐지만 확정할 수 없어서 자동 취소했을 때(C-406). confirmPayment만 돌려준다 */
export const AUTO_CANCEL_ERRORS = {
  HOLD_EXPIRED: `결제 가능 시간(${HOLD_MINUTES}분)이 지나서 결제를 취소했어요. ${REFUNDED}`,
  AMOUNT_MISMATCH: `결제 금액이 달라서 결제를 취소했어요. ${REFUNDED}`,
  SLOT_SOLD: `그 사이 매물이 판매되어 결제를 취소했어요. ${REFUNDED}`,
  SLOT_STARTED: `서비스가 이미 시작해서 결제를 취소했어요. ${REFUNDED}`,
  ALREADY_RESERVED: `이미 예약한 매물이라 이번 결제는 취소했어요. ${REFUNDED}`,
} as const;

export type PaymentErrorCode = keyof typeof PAYMENT_ERRORS | keyof typeof AUTO_CANCEL_ERRORS;
export type UnconfirmedCode = keyof typeof UNCONFIRMED_ERRORS;

/**
 * 정리 작업이 결제 안 함으로 둔 주문의 실패 코드(failure_code, W12 ②). 화면에 보여 주는 코드가 아니다.
 * 결제사 실패로 적힌 주문처럼, 그 뒤 결제가 들어오면 포트원에 다시 물어 결제 대기처럼 처리한다
 */
export const ABANDONED_ORDER_CODE = 'ABANDONED';

/** 주문에 기록된 실패 코드를 확정 못 한 이유로 읽는다. 다른 값이면 SLOT_SOLD */
export function toUnconfirmedCode(failureCode: string | null): UnconfirmedCode {
  return failureCode && failureCode in UNCONFIRMED_ERRORS
    ? (failureCode as UnconfirmedCode)
    : 'SLOT_SOLD';
}

/** 실패에 더 붙는 값. 해당 코드에서만 온다 */
export type PaymentError = ResultError & {
  /** ALREADY_HOLDING: 지금 홀딩 중인 매물("그 매물로 가기") */
  heldSlotId?: string;
  /** PAYMENT_CANCELLED·PAYMENT_FAILED: 결제하려던 매물 */
  slotId?: string;
  /** PAYMENT_CANCELLED·PAYMENT_FAILED: 홀딩이 남았으면 예약 확인 화면으로 돌아가 다시 결제(D12) */
  holdActive?: boolean;
  /** confirmPayment의 HOLD_EXPIRED·AMOUNT_MISMATCH·SLOT_SOLD·SLOT_STARTED·ALREADY_RESERVED: 결제를 자동 취소했으면 true, 아직 취소하지 못했으면 false */
  autoCancelled?: boolean;
};

export type PaymentResult<T> = { ok: true; data: T } | { ok: false; error: PaymentError };

export function paymentFail(
  code: keyof typeof PAYMENT_ERRORS,
  extra: Omit<PaymentError, 'code' | 'message'> = {},
): { ok: false; error: PaymentError } {
  return { ok: false, error: { code, message: PAYMENT_ERRORS[code], ...extra } };
}

export function autoCancelFail(code: keyof typeof AUTO_CANCEL_ERRORS): {
  ok: false;
  error: PaymentError;
} {
  return { ok: false, error: { code, message: AUTO_CANCEL_ERRORS[code], autoCancelled: true } };
}

export function unconfirmedFail(code: UnconfirmedCode): { ok: false; error: PaymentError } {
  return { ok: false, error: { code, message: UNCONFIRMED_ERRORS[code], autoCancelled: false } };
}
