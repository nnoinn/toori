// 디자이너 이름(S-110, #615, 12/1 nnoinn) 정책 값. 메뉴 저장 검사(정민석)가 읽고, 화면·서버가 같이 쓴다.
// DB는 길이를 보지 않고 앞뒤 공백·빈 글자만 막는다(check `menus_designer_name_check` 등, 0026)

/** 디자이너 이름: 앞뒤 공백을 뺀 길이로 20자까지. 비우면 이름 없음 */
export const DESIGNER_NAME_MAX = 20;
