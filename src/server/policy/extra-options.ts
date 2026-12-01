// 추가 요금 옵션(S-111, #659, 11/29 nnoinn) 정책 값. 메뉴 저장 검사(정민석)가 읽고, 화면·서버가 같이 쓴다.
// 줄 모양(ExtraOption)은 스키마 파일(src/db/schema/shops.ts)에 있다. DB는 배열인지와 줄 수(EXTRA_OPTIONS_PER_MENU)만 본다

export type { ExtraOption } from '@/db/schema/shops';

/** 옵션 이름: 앞뒤 공백을 빼고 1~30자 */
export const EXTRA_OPTION_NAME_MAX = 30;

/** 하나만 고르기 묶음 이름: 1~20자, 비우면 묶음 없음 */
export const EXTRA_OPTION_GROUP_MAX = 20;

/** 금액: 100원~1,000,000원, 10원 단위(정가와 같은 상한·단위). 0원 옵션은 받지 않는다 */
export const EXTRA_OPTION_AMOUNT_MIN = 100;
export const EXTRA_OPTION_AMOUNT_MAX = 1_000_000;
export const EXTRA_OPTION_AMOUNT_STEP = 10;

/** 메뉴 하나에 줄 수 상한. DB check(menus·slots·slot_window_menus의 extra_options)도 같은 숫자다 */
export const EXTRA_OPTIONS_PER_MENU = 10;
