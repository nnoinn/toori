// 원장님 문의하기(S-413, 연결 31 #719) 화면 주소. 왼쪽 메뉴 아래 [문의하기], 내 계정의 '고객센터',
// 예약 상세의 [이 예약 문의하기], 답변 알림이 같이 쓴다. 답변 알림(#734)은 /owner/inquiries/{문의 id}를 연다(#719 정민석).
// 고객 문의(C-109, /me/inquiries)와 같은 틀이고 주소만 원장님 화면 아래에 둔다

/** 문의하기(보낸 문의 목록과 [새 문의 쓰기]) */
export const OWNER_INQUIRIES_PATH = '/owner/inquiries';

/** 문의 쓰기 창 */
export const OWNER_NEW_INQUIRY_PATH = `${OWNER_INQUIRIES_PATH}/new`;

/** 쓰기 창에 관련 예약을 붙이는 주소 값 이름. 고객 쓰기 창과 같다. 예: /owner/inquiries/new?reservation={예약 id} */
export const OWNER_INQUIRY_RESERVATION_PARAM = 'reservation';

/** 보낸 문의 상세 */
export function ownerInquiryPath(inquiryId: string): string {
  return `${OWNER_INQUIRIES_PATH}/${encodeURIComponent(inquiryId)}`;
}

/** 문의 쓰기 창. 예약 상세에서 열면 그 예약이 붙은 채로 열린다 */
export function ownerNewInquiryPath(reservationId?: string | null): string {
  if (!reservationId) return OWNER_NEW_INQUIRY_PATH;
  return `${OWNER_NEW_INQUIRY_PATH}?${new URLSearchParams({ [OWNER_INQUIRY_RESERVATION_PARAM]: reservationId })}`;
}
