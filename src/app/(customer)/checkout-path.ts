// 예약 확인 화면 주소(/checkout/[slotId], C-404). 매물 상세·시간대 상세의 [예약하기], 결제 중 칩·알약이 같이 쓴다.
// 화면 파일끼리 서로 가져오는 고리(예약하기 → 고르는 창 → 결제 중 칩 → 예약하기)가 생기지 않게 따로 둔다

/** 예약 확인 화면 주소 */
export function checkoutPath(slotId: string): string {
  return `/checkout/${slotId}`;
}
