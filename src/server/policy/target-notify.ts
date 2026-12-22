// 대상 지정 알림(A-109, 3단계 3-B) 정책 값. 운영자 알림 보내기 화면과 서버 검사가 같이 쓴다.
// 숫자는 12/10 기본값이다(🟡, 강규민 계획을 사용자가 확인). 써 보고 바꿀 수 있다.

/** 제목: 앞뒤 공백을 빼고 1~40자. 광고성이면 앞에 "(광고) "가 더 붙는다 */
export const TARGET_NOTIFY_TITLE_MAX = 40;

/** 본문: 앞뒤 공백을 빼고 1~200자. 광고성이면 끝에 알림 끄는 방법이 더 붙는다 */
export const TARGET_NOTIFY_BODY_MAX = 200;

/** 누르면 열 주소: 투리 안 주소(`/`로 시작)만, 300자까지. 비우면 받는 사람의 알림함 */
export const TARGET_NOTIFY_URL_MAX = 300;

/** 한 번에 보낼 수 있는 사람 수. 넘으면 조건을 좁혀 달라고 한다 */
export const TARGET_NOTIFY_RECIPIENTS_MAX = 2000;

/** 회원 목록에서 한 번에 고를 수 있는 사람 수(A-109 ③, 🟡 12/23). 회원 목록이 보여 주는 줄 수와 같다 */
export const TARGET_NOTIFY_ACCOUNTS_MAX = 200;

/** 응답 뒤 푸시를 동시에 보내는 사람 수 */
export const TARGET_NOTIFY_PUSH_CONCURRENCY = 10;
