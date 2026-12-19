// 서비스 점검(A-117, #881) 정책 값. 명세: docs/stage3-spec.md A-117.

/** 프록시가 점검 표를 다시 읽는 간격(초). 켜고 끄면 이 시간 안에 모든 화면에 반영된다 */
export const MAINTENANCE_REFRESH_SECONDS = 30;

/**
 * 프록시가 점검 표를 기다리는 시간(밀리초). 넘으면 읽지 못한 것으로 보고 마지막으로 읽은 값을 쓴다.
 * 프록시는 모든 화면보다 먼저 돌아서, DB가 대답하지 않을 때 화면까지 같이 멈추지 않게 짧게 둔다
 */
export const MAINTENANCE_READ_TIMEOUT_MS = 1000;

/** 끝 시각을 모를 때(비상 스위치) 다시 시도하라고 알리는 시간(초, Retry-After) */
export const MAINTENANCE_RETRY_SECONDS = 5 * 60;
