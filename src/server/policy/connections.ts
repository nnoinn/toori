// 바깥 서비스와 DB의 답을 기다리는 시간(3-1 공-6, 12/25). 넘으면 멈추고 안내해서 화면이 끝없이 기다리지 않게 한다.
// 국세청(nts.ts)·AI(ai.ts)·점검 표(maintenance.ts)는 각 파일에, 포트원·카카오·푸시는 부르는 코드에 있다.

/**
 * 로그인 서버(Supabase Auth)를 기다리는 시간(밀리초). 화면을 열 때마다 도는 로그인 확인은 다시 시도까지 모두 합쳐 이 시간 안에 끝낸다.
 * 요청마다 따로 재면 라이브러리가 실패한 토큰 갱신을 9번까지 다시 해서 28초가 걸렸다(#1023)
 */
export const AUTH_TIMEOUT_MS = 5000;

/**
 * 로그인 서버가 AUTH_TIMEOUT_MS 동안 답하지 않은 직후(AUTH_DOWN_WINDOW_MS 동안)에 서버 함수(Server Action) 요청이 기다리는 시간(밀리초).
 * 버튼과 매물 목록이 보내는 이 요청들은 브라우저가 한 번에 하나씩 보내서, 저마다 5초를 기다리면 그 줄이 끝날 때까지 화면이 오류 화면으로 바뀌지 못한다(내 예약에서 25초 넘게)
 */
export const AUTH_DOWN_ACTION_TIMEOUT_MS = 1000;
export const AUTH_DOWN_WINDOW_MS = 30_000;

/** 네이버 로그인 때 네이버 프로필을 기다리는 시간(밀리초) */
export const NAVER_PROFILE_TIMEOUT_MS = 5000;

/** 파일 저장소와 회원 삭제(관리자 권한 Supabase 연결)를 기다리는 시간(밀리초). 등록증 파일을 내려받고 다시 올리기도 해서 길게 둔다 */
export const SUPABASE_ADMIN_TIMEOUT_MS = 30_000;

/** DB에 접속될 때까지 기다리는 시간(초). postgres.js 기본값은 30초다 */
export const DB_CONNECT_TIMEOUT_SECONDS = 10;
