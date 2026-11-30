// 공지(A-107, 3단계 3-A) 정책 값. 운영자 공지 쓰기 화면과 서버 검사, 공지 띠가 같이 쓴다.
// 명세(docs/stage3-spec.md A-107)에 숫자가 없어서 정한 기본값이다(11/30 강규민 제안, PR에서 nnoinn 확인).

/** 제목: 앞뒤 공백을 빼고 1~40자. 알림함에는 "[공지] 제목"으로, 띠에는 한 줄로 보인다 */
export const NOTICE_TITLE_MAX = 40;

/** 본문: 앞뒤 공백을 빼고 1~1,000자. 공지 본문 화면에 줄바꿈 그대로 보인다 */
export const NOTICE_BODY_MAX = 1000;

/** 띠 기간: 쓴 때부터 1~30일. 운영자 화면은 7일을 골라 둔다 */
export const NOTICE_BANNER_DAYS_MIN = 1;
export const NOTICE_BANNER_DAYS_MAX = 30;
export const NOTICE_BANNER_DAYS_DEFAULT = 7;

/** 알림함 알림의 내용 줄: 본문 앞 100자(넘으면 …). 전체는 공지 본문 화면에서 본다 */
export const NOTICE_INBOX_PREVIEW_MAX = 100;

/** 기기 쿠키에 기억하는 닫은 공지 수(가장 최근 것부터). 띠 기간이 30일까지라 넉넉하다 */
export const NOTICE_DISMISSED_KEEP = 10;
