// 활동이 줄어든 샵(A-112)의 실패 코드와 화면 문구. 화면은 error.message를 그대로 보여준다.

import { fail } from '@/lib/result';
import { ADMIN_REASON_LIMIT } from '@/server/policy/admin';

export const INACTIVE_SHOP_ERRORS = {
  /** 샵이 없거나 승인된 샵이 아니다(탈퇴·반려) */
  SHOP_NOT_FOUND: '승인된 샵을 찾을 수 없어요. 탈퇴했는지 확인해 주세요',
  /** 샵 원장님 계정이 탈퇴했다 */
  OWNER_NOT_FOUND: '이 샵의 원장님 계정을 찾을 수 없어요. 탈퇴했는지 확인해 주세요',
  /** 한꺼번에 알림: 고른 샵이 없거나, 샵 id가 아니거나, 한 번에 보낼 수 있는 수를 넘었다 */
  INVALID_SHOPS: '고른 샵을 확인하지 못했어요. 목록을 새로 고친 뒤 다시 골라 주세요',
  MEMO_TOO_LONG: `메모는 ${ADMIN_REASON_LIMIT.toLocaleString('ko-KR')}자까지 쓸 수 있어요`,
} as const;

export type InactiveShopErrorCode = keyof typeof INACTIVE_SHOP_ERRORS;

export function inactiveShopFail(code: InactiveShopErrorCode) {
  return fail(code, INACTIVE_SHOP_ERRORS[code]);
}
