// 이용 만족도 별점(C-508, 3단계 3-A) 정책 값. 별점 저장 함수·내 예약 상세의 별점 칸·별점 알림 작업이 같이 쓴다.

/** 별은 1~5개, 1개 단위(명세 C-508) */
export const RATING_SCORE_MIN = 1;
export const RATING_SCORE_MAX = 5;

/** 서비스가 끝난 뒤 별점을 남길 수 있는 기간(일, 명세 🟡). 알림이나 내 예약 상세에서 남긴다 */
export const RATING_WINDOW_DAYS = 7;

/**
 * 별점을 묻는 알림은 서비스가 끝난 뒤 이 시간 안에만 보낸다(12/1 강규민 제안, #691).
 * 문구가 "오늘 이용하신"이고, 예약 작업이 멈췄다 돌아오거나 처음 켤 때 지난 7일 치 알림이 한꺼번에 가지 않게 한다
 */
export const RATING_PROMPT_WINDOW_HOURS = 24;
