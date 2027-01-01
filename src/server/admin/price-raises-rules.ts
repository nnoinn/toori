// 정가 부풀리기 감지(A-113, 3단계 3-B). 메뉴 정가를 올린 직후 그 메뉴로 매물을 올리면 할인이 실제보다 커 보인다.
// 의심되는 메뉴를 운영자에게 보여 주기만 하고 막지 않는다. 운영자가 보고 [확인함]을 남긴다. 화면과 서버가 같이 쓴다.

import { z } from 'zod';

import { fail } from '@/lib/result';
import { ADMIN_REASON_LIMIT } from '@/server/policy/admin';

/** 운영자 [확인함] 표시(admin_actions.action). 대상은 메뉴(target_type 'menu'), 메모는 선택 */
export const PRICE_RAISE_CHECKED_ACTION = 'menu.price_raise_check';
export const MENU_TARGET_TYPE = 'menu';

export const PRICE_RAISE_ERRORS = {
  /** 메뉴 id나 본 시각이 틀렸거나, 지금은 의심 목록에 없는 메뉴다(기간이 지났거나 샵이 탈퇴) */
  NOT_FOUND: '지금은 목록에 없는 메뉴예요. 목록을 새로 고쳐 주세요',
  /** 운영자가 목록을 본 뒤 의심되는 매물이 더 올라왔다. 못 본 매물까지 확인한 것이 되지 않게 막는다 */
  CHANGED: '그 사이 이 메뉴로 매물이 더 올라왔어요. 목록을 새로 고쳐 다시 확인해 주세요',
  /** 이 매물까지 이미 확인했다. 답을 받지 못해 다시 누르거나 다른 운영자가 먼저 눌렀을 때 기록이 두 줄이 되지 않게 막는다 */
  ALREADY_CHECKED: '이미 확인한 메뉴예요. 목록을 새로 고쳐 주세요',
  MEMO_TOO_LONG: `메모는 ${ADMIN_REASON_LIMIT.toLocaleString('ko-KR')}자까지 쓸 수 있어요`,
} as const;

export function priceRaiseFail(code: keyof typeof PRICE_RAISE_ERRORS) {
  return fail(code, PRICE_RAISE_ERRORS[code]);
}

/** [확인함] 입력. seenAt은 화면에서 본 마지막 의심 매물의 시각(PriceRaise.at)이다 */
export const priceRaiseCheckSchema = z.object({
  menuId: z.uuid(),
  seenAt: z.iso.datetime(),
  memo: z.string().optional(),
});
