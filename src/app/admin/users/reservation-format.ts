// 운영자 고객 상세의 '예약' 칸 주소(A-102, #1023 운-1). 화면 코드에서만 쓴다.

/** 고객 상세 안에서 이 칸의 자리. 쪽을 넘겨도 이 칸이 보인다 */
export const CUSTOMER_RESERVATIONS_ANCHOR = 'reservations';

/** 예약의 그 쪽을 여는 주소. 1쪽은 적지 않는다 */
export function customerReservationsHref(customerId: string, page: number): string {
  const search = page > 1 ? `?page=${page}` : '';
  return `/admin/users/customers/${customerId}${search}#${CUSTOMER_RESERVATIONS_ANCHOR}`;
}
