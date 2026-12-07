// 고객 문의하기(C-109, 연결 31 #719) 화면 주소. 내 정보의 '고객센터', 내 예약 상세의 [문의하기], 답변 알림이 같이 쓴다.
// 쓰기 창은 메뉴 없는 화면((focus)/me/inquiries/new), 내 문의 목록·상세는 메뉴가 있는 화면((tabs)/me/inquiries)이다.
// 답변 알림(#734)은 /me/inquiries/{문의 id}를 연다.

/** 내 문의 목록 */
export const MY_INQUIRIES_PATH = '/me/inquiries';

/** 문의 쓰기 창 */
export const NEW_INQUIRY_PATH = `${MY_INQUIRIES_PATH}/new`;

/** 쓰기 창에 관련 예약을 붙이는 주소 값 이름. 예: /me/inquiries/new?reservation={예약 id} */
export const INQUIRY_RESERVATION_PARAM = 'reservation';

/** 내 문의 상세 */
export function myInquiryPath(inquiryId: string): string {
  return `${MY_INQUIRIES_PATH}/${encodeURIComponent(inquiryId)}`;
}

/** 문의 쓰기 창. 내 예약 상세에서 열면 그 예약이 붙은 채로 열린다 */
export function newInquiryPath(reservationId?: string | null): string {
  if (!reservationId) return NEW_INQUIRY_PATH;
  return `${NEW_INQUIRY_PATH}?${new URLSearchParams({ [INQUIRY_RESERVATION_PARAM]: reservationId })}`;
}
