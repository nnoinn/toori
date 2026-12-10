// 예약·결제 함수가 돌려주는 값 (연결 #8, #121). 시각은 ISO 문자열이다(Countdown의 targetAt·serverNow에 그대로).
// 화면과 서버 어디서나 가져올 수 있다.

import type { ExtraOption } from '@/db/schema/shops';

/** holdSlot 결과. 타이머는 holdExpiresAt과 serverNow로 계산한다(서버 시각 기준) */
export type HoldInfo = {
  slotId: string;
  holdExpiresAt: string;
  serverNow: string;
};

/** 결제 금액(previewCheckoutAmount 결과). 화면은 계산하지 않고 이 값을 그대로 보여준다(C-407) */
export type CheckoutAmount = {
  /** 판매가(할인가, 옵션 빼고) */
  salePrice: number;
  /** 고른 추가 요금 옵션 금액 합(할인 없는 정가, S-111). 안 고르면 0 */
  optionsAmount: number;
  /** 예약 금액 = 판매가 + 옵션 금액 */
  bookingAmount: number;
  /** 쿠폰으로 뺀 금액(예약 금액까지만). 쿠폰을 안 쓰면 0 */
  couponAmount: number;
  /** 실제 결제액 = 예약 금액 − 쿠폰 */
  amount: number;
};

/** getMyHold 결과(예약 확인 화면). 금액은 서버가 계산한다. 쿠폰 없는 금액이고, 쿠폰을 고르면 previewCheckoutAmount 값을 보여준다(#300) */
/** getMyActiveHold 결과: 지금 내 홀딩(한 사람은 하나). 고객 화면의 결제 중 칩·알약에 쓴다(#363) */
export type ActiveHold = HoldInfo & {
  shopName: string;
  menuName: string;
  /** 서비스 시작 시각(ISO) */
  startAt: string;
};

export type MyHold = HoldInfo &
  CheckoutAmount & {
    /**
     * 이 매물에서 고를 수 있는 추가 요금 옵션 줄(S-111, 매물에 적힌 순서). 없으면 빈 목록.
     * 고르면 그 id를 previewCheckoutAmount·startPayment의 optionIds로 넘긴다. 금액은 옵션을 고르기 전 값(옵션 0)이다
     */
    extraOptions: ExtraOption[];
  };

/** startPayment 결과. PortOne.requestPayment에 그대로 넣는다. 결제창 값이 더 필요하면 W11에서 칸을 더한다 */
export type PaymentRequest = {
  storeId: string;
  channelKey: string;
  paymentId: string;
  orderName: string;
  totalAmount: number;
  currency: 'CURRENCY_KRW';
  /** 결제 뒤 돌아오는 화면(/payment/result). 포트원이 paymentId(실패하면 code·message도)를 붙인다 */
  redirectUrl: string;
};

/** confirmPayment 결과. 결제 완료 화면은 예약 상세(/reservations/[reservationId])로 연결한다(10/28 결정) */
export type ConfirmedReservation = {
  reservationId: string;
  /** 예약번호 8자리(화면 표시용) */
  reservationCode: string;
};
