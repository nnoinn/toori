/** 결제가 끝났을 수도 있는 화면인지(예약 확인 /checkout/…, 결제 결과 /payment/…) */
export function isPaymentPath(pathname: string): boolean {
  return /^\/(checkout|payment)(\/|$)/.test(pathname);
}

/** 결제 화면의 오류 문구. 결제가 됐는지 모르는 채로 다시 결제하지 않게 한다 */
export const PAYMENT_ERROR_DESCRIPTION =
  '이미 결제했다면 다시 결제하지 말고 내 예약에서 먼저 확인해 주세요.';
