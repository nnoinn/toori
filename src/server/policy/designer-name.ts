// 디자이너 이름(S-110, #615, 12/1 nnoinn)과 디자이너 목록(S-414, #793 12/8) 정책 값. 메뉴 저장 검사(정민석)가 읽고, 화면·서버가 같이 쓴다.
// 메뉴·매물·시간대 서비스·부분 마감의 이름 칸은 DB가 길이를 보지 않고 앞뒤 공백·빈 글자만 막는다(check `menus_designer_name_check` 등, 0026).
// 디자이너 목록(designers, 0035)은 DB가 아래 숫자로 길이도 막는다. 숫자를 바꾸면 스키마 check와 마이그레이션도 같이 바꾼다(designers.db.test.ts가 같은지 본다)

/** 디자이너 이름: 앞뒤 공백을 뺀 길이로 20자까지. 비우면 이름 없음 */
export const DESIGNER_NAME_MAX = 20;

/** 🟡 디자이너 직급(선택): 앞뒤 공백을 뺀 길이로 10자까지 (S-414, #793) */
export const DESIGNER_TITLE_MAX = 10;

/** 🟡 디자이너 소개(선택): 앞뒤 공백을 뺀 길이로 200자까지 (S-414, #793) */
export const DESIGNER_INTRO_MAX = 200;
