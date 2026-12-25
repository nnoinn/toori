// 활동이 줄어든 샵(A-112)의 실패 코드와 화면 문구. 화면은 error.message를 그대로 보여준다.

import { fail } from '@/lib/result';
import { ADMIN_REASON_LIMIT } from '@/server/policy/admin';
import { TARGET_NOTIFY_ERRORS } from '@/server/target-notify/errors';

export const INACTIVE_SHOP_ERRORS = {
  /** 샵이 없거나 승인된 샵이 아니다(탈퇴·반려) */
  SHOP_NOT_FOUND: '승인된 샵을 찾을 수 없어요. 탈퇴했는지 확인해 주세요',
  /** 샵 원장님 계정이 탈퇴했다 */
  OWNER_NOT_FOUND: '이 샵의 원장님 계정을 찾을 수 없어요. 탈퇴했는지 확인해 주세요',
  /** 한꺼번에 알림: 고른 샵이 없거나, 샵 id가 아니거나, 한 번에 보낼 수 있는 수를 넘었다 */
  INVALID_SHOPS: '고른 샵을 확인하지 못했어요. 목록을 새로 고친 뒤 다시 골라 주세요',
  MEMO_TOO_LONG: `메모는 ${ADMIN_REASON_LIMIT.toLocaleString('ko-KR')}자까지 쓸 수 있어요`,
  /** 알림 양식을 고르지 않았거나 없는 양식이다 */
  NOTICE_INVALID: '보낼 알림 양식을 골라 주세요',
  /** 직접 쓰기: 제목·본문은 대상 지정 알림(A-109)과 같은 검사 */
  TITLE_REQUIRED: TARGET_NOTIFY_ERRORS.TITLE_REQUIRED,
  TITLE_TOO_LONG: TARGET_NOTIFY_ERRORS.TITLE_TOO_LONG,
  BODY_REQUIRED: TARGET_NOTIFY_ERRORS.BODY_REQUIRED,
  BODY_TOO_LONG: TARGET_NOTIFY_ERRORS.BODY_TOO_LONG,
  /** 직접 쓰기: 누르면 열 화면은 정해 둔 원장님 화면 중에서만 */
  LINK_INVALID: '누르면 열 화면을 목록에서 다시 골라 주세요',
  /** 보내기 번호(sendId)는 대상 지정 알림(A-109)과 같은 검사 */
  SEND_ID_INVALID: TARGET_NOTIFY_ERRORS.SEND_ID_INVALID,
  ALREADY_SENT: TARGET_NOTIFY_ERRORS.ALREADY_SENT,
} as const;

export type InactiveShopErrorCode = keyof typeof INACTIVE_SHOP_ERRORS;

export function inactiveShopFail(code: InactiveShopErrorCode) {
  return fail(code, INACTIVE_SHOP_ERRORS[code]);
}
