// 운영자 문제 대처(#373) 정책 값. 화면과 서버가 같이 쓴다.

/** 운영자 처리 사유(필수, #373 공통 규칙)의 안전 상한. 화면은 그 전에 입력을 멈춘다 */
export const ADMIN_REASON_LIMIT = 1000;

/**
 * 결제 정리 작업이 고치지 못한 주문으로 보는 나이(#373 ①). 주문이 정리 대상(STALE_ORDER_MINUTES 30분)이 된 뒤
 * 정리 작업(10분마다)이 세 번쯤 돌고도 남은 주문이다
 */
export const STUCK_ORDER_MINUTES = 60;

/**
 * 끝나지 않은 환불로 보는 나이(#373 ①). 진행 중 취소가 정리 대상(STALE_CANCEL_MINUTES 5분)이 된 뒤
 * 정리 작업이 두세 번 돌고도 남은 것이다
 */
export const STUCK_CANCEL_MINUTES = 30;

/**
 * 활동이 줄어든 샵(A-112): 마지막으로 매물을 올린 지(매물이 없으면 승인된 지) 이 날수를 넘긴 승인된 샵이다.
 * [연락함]을 남긴 지 이 날수가 안 된 샵은 운영자 첫 화면 카드 수에서 뺀다(목록에는 남는다, 🟡)
 */
export const INACTIVE_SHOP_DAYS = 14;

/**
 * 활동이 줄어든 샵 목록에 한 번에 보여 주는 샵 수(오래 멈춘 샵부터, 넘으면 "외 N곳"). 체크 칸으로 고른 샵에 한꺼번에 보내는
 * 알림도 한 번에 이 수까지다(12/15 nnoinn, 보이는 줄만 고를 수 있다)
 */
export const INACTIVE_SHOP_LIST_MAX = 200;

/**
 * 정가 부풀리기 의심(A-113): 메뉴 정가를 올린 지 이 날수 안에 그 메뉴로, 올리기 전보다 비싼 정가의 매물을 올렸으면 의심이다.
 * 표시만 하고 막지 않는다. 운영자가 지켜보는 용도라 7일로 둔다(12/22 nnoinn)
 */
export const PRICE_RAISE_DAYS = 7;

/** 정가 확인 목록(A-113)에서 보여 주는 기간: 최근 이 날수 안에 올린 의심 매물만(12/22 nnoinn) */
export const PRICE_RAISE_LIST_DAYS = 30;

/** 정가 확인 목록에 한 번에 보여 주는 메뉴 수(확인하지 않은 것부터, 넘으면 "최근 N건만") */
export const PRICE_RAISE_LIST_MAX = 200;

/** 핵심 지표의 재이용률(A-106): 첫 예약 뒤 이 날수 안에 다시 예약한 고객을 센다 */
export const REUSE_DAYS = 60;
