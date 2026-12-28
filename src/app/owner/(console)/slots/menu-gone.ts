// 메뉴를 고른 채 화면을 떠난 사이 그 메뉴를 숨겼을 때(업종을 바꿨을 때도 같다) 다시 고르게 한다 (SLOT-23, #1034 원-6).
// 한 시술 등록·수정(slot-form.tsx)과 시간대 등록(window/window-form.tsx)이 같이 쓴다
import { MENU_CHANGED } from './seen-menu';

export const CHOSEN_MENU_GONE_MESSAGE =
  '고른 메뉴는 숨겼거나 지금 업종에 없는 메뉴예요. 메뉴부터 다시 골라 주세요';

/** 메뉴를 골랐는데 지금 목록에 하나도 남지 않았는지. 하나라도 남았으면 그 메뉴로 이어서 올린다 */
export function chosenMenusGone(
  menus: readonly { id: string }[],
  chosenIds: Iterable<string>,
): boolean {
  const chosen = new Set(chosenIds);
  return chosen.size > 0 && !menus.some((menu) => chosen.has(menu.id));
}

/** 서버가 고른 메뉴가 없거나(숨김) 바뀌었다고 답했는지. 화면의 메뉴 목록이 예전 것이라 새로 받아야 한다 */
export function needsFreshMenus(code: string): boolean {
  return code === MENU_CHANGED || code === 'MENU_NOT_FOUND';
}
