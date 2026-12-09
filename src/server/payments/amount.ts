// 결제 금액 (X-201, C-407). 결제 시작(주문 저장)과 예약 확인 화면(getMyHold)이 같은 함수로 계산한다.
// 쿠폰(3단계, C-407)은 여기에 끼운다. 수수료·정산은 예약 금액 기준이라 쿠폰과 상관없다(정산 계산 #134).
// 예약 금액(S-111 ②, #659) = 판매가 + 고른 옵션 금액(할인 없는 정가) − 방문 처리 때 뺀 옵션 금액. 옵션이 없으면 판매가와 같다.
// 수수료·정산 기준 금액과 고객 취소·합의 후 취소의 원장님 기준 금액이 이 금액을 쓴다(docs/settlement-examples.md 2장).
// 계산만 하는 함수라 화면과 서버 어디서나 가져올 수 있다.

/** subject는 조사까지 붙인 이름(예: '판매가가') */
function assertWon(subject: string, value: number, { positive = false } = {}): void {
  if (!Number.isInteger(value) || value < 0 || (positive && value === 0)) {
    throw new RangeError(`${subject} 올바르지 않아요: ${value}`);
  }
}

/**
 * 예약 금액 = 판매가 + 고른 옵션 금액 − 뺀 옵션 금액.
 * 뺀 옵션은 고른 옵션 중에서만 빼므로 고른 옵션 금액보다 클 수 없다(크면 에러)
 */
export function bookingAmountOf(input: {
  salePrice: number;
  optionsAmount: number;
  skippedOptionsAmount?: number;
}): number {
  const { salePrice, optionsAmount, skippedOptionsAmount = 0 } = input;
  assertWon('판매가가', salePrice, { positive: true });
  assertWon('옵션 금액이', optionsAmount);
  assertWon('뺀 옵션 금액이', skippedOptionsAmount);
  if (skippedOptionsAmount > optionsAmount) {
    throw new RangeError(
      `뺀 옵션 금액이 고른 옵션 금액보다 커요: ${skippedOptionsAmount} > ${optionsAmount}`,
    );
  }
  return salePrice + optionsAmount - skippedOptionsAmount;
}

/** 실제 결제액 = 판매가 − 쿠폰. 쿠폰이 판매가보다 크면 판매가까지만 뺀다 */
export function calcPaymentAmount(input: { salePrice: number; couponAmount?: number }): {
  salePrice: number;
  couponAmount: number;
  amount: number;
} {
  const { salePrice, couponAmount = 0 } = input;
  if (!Number.isInteger(salePrice) || salePrice <= 0) {
    throw new RangeError(`판매가가 올바르지 않아요: ${salePrice}`);
  }
  if (!Number.isInteger(couponAmount) || couponAmount < 0) {
    throw new RangeError(`쿠폰 금액이 올바르지 않아요: ${couponAmount}`);
  }
  const applied = Math.min(couponAmount, salePrice);
  return { salePrice, couponAmount: applied, amount: salePrice - applied };
}
