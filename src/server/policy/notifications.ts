// 알림·광고성 동의 정책 (연결 #5, Issue #48 6장, C-601, C-602). 시각은 한국 시간이다.

/** 예약 리마인드: 서비스 시작 2시간 전과 15분 전(분, C-602) */
export const REMINDER_MINUTES_BEFORE = [120, 15] as const;

/** 관심 지역 새 매물 알림을 하루 1번 보내는 시각(시, C-601) */
export const INTEREST_DIGEST_HOUR = 13;

/** 관심 동네(C-601)를 한 사람이 고를 수 있는 수(#1127) */
export const INTEREST_AREA_MAX = 50;

/** 조건 알림(C-604)을 한 사람이 만들 수 있는 개수(🟡, #750) */
export const ALERT_CONDITION_MAX = 5;

/** 광고성 알림을 보내지 않는 시간(시). 21시부터 다음 날 8시 전까지(야간 전송은 별도 동의 필요) */
export const PUSH_QUIET_HOURS = { start: 21, end: 8 } as const;

/** 광고성 정보 수신 동의를 다시 확인하는 주기(개월) */
export const MARKETING_CONSENT_RECHECK_MONTHS = 24;

/**
 * 푸시를 보내기 시작하고 이만큼(분)이 지나도 결과가 없으면 보내다 멈춘 것으로 본다(#1023 서-12).
 * 서버가 한 번에 일할 수 있는 시간(가장 긴 작업이 5분)보다 길어야 한다. 짧으면 보내는 중인 알림을 두 번 보낼 수 있다
 */
export const PUSH_SENDING_MINUTES = 10;

/** 여러 사람에게 보내는 알림을 알림함에 한 번에 저장하는 사람 수(#1023 서-18). 사람 수를 자르지 않고 이만큼씩 나눠 모두 저장한다 */
export const NOTIFICATION_SAVE_CHUNK = 500;

/**
 * 차례를 기다리는 푸시를 한 번에 꺼내 동시에 보내는 사람 수(#1023 서-18). 12/25에 답이 0.1초 걸리는 가짜 푸시 서버로 재 보니
 * 동시에 10개면 1분에 약 5천 건, 100개면 약 4만 건이었다. 보내다 서버가 멈추면 받았는지 알 수 없는 사람이 이만큼까지 생긴다
 */
export const PUSH_QUEUE_BATCH = 100;

/** 알림을 저장한 서버 함수가 응답 뒤에 푸시를 보내는 시간(초). 지나면 남은 것은 5분마다 도는 리마인드 작업이 이어서 보낸다 */
export const PUSH_QUEUE_AFTER_SECONDS = 40;

/** 리마인드 작업이 시작하고 이만큼(초) 지나면 차례를 기다리는 푸시를 더 꺼내지 않는다. 작업 시간(60초) 안에 기록까지 남긴다 */
export const PUSH_QUEUE_CRON_SECONDS = 25;

/** 차례를 기다린 지 이만큼(분) 지나도 보내지 못했으면 운영자 화면의 '보내지 못함'에 보인다 */
export const PUSH_QUEUE_LATE_MINUTES = 60;

/** 이만큼(시간) 지난 알림의 푸시는 늦어서 보내지 않는다. 푸시를 들고 있는 시간(24시간)과 같다. 알림함에는 있다 */
export const PUSH_QUEUE_HOURS = 24;

/**
 * 저장은 됐는데 보내지 못한 예약 확정·취소 알림(#1023 서-13)을 찾을 때, 끝난 지 이만큼(분)이 지난 것부터 본다.
 * 그 전에는 응답 뒤에 보내는 중일 수 있다. 겹쳐도 같은 알림은 한 번만 가므로 짧아도 된다
 */
export const MISSED_ALERT_WAIT_MINUTES = 2;

/** 이만큼(시간) 전까지 끝난 것에서 빠진 알림을 찾는다. 전체 점검으로 예약 작업이 쉰 시간보다 길어야 한다 */
export const MISSED_ALERT_HOURS = 24;

/** 알림함에서 보여주는 기간(일). 지난 알림은 정리 작업으로 지운다(#371, 11/13 nnoinn) */
export const NOTIFICATION_INBOX_DAYS = 90;

/** 화면 안내(투리를 보고 있을 때 화면 위 가운데)를 보여 주는 시간(초, #371 11/13 nnoinn) */
export const NOTIFICATION_TOAST_SECONDS = 5;

/** 투리를 보고 있을 때 새 알림을 확인하는 간격(초). 푸시 알림을 켜지 않은 기기도 1분 안에 화면 안내가 뜬다(#371 11/13 nnoinn) */
export const NOTIFICATION_CHECK_SECONDS = 60;

/**
 * 열어 둔 화면을 저절로 새로 읽는 간격(초, 12/25 nnoinn). 원장님 대시보드와 예약 현황은 새 알림이 오거나 다른 탭에서 돌아오면 바로 읽고,
 * 알림이 없는 변화(손님이 결제 중, 지난 시각)는 이 간격으로 읽는다
 */
export const AUTO_REFRESH_SECONDS = 300;
