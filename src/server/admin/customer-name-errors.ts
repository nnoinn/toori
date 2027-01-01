// 운영자의 고객 이름 고치기(#1248)의 실패 코드와 화면 문구. 화면은 error.message를 그대로 보여준다.

import { fail } from '@/lib/result';
import { ADMIN_REASON_LIMIT } from '@/server/policy/admin';

export const CUSTOMER_NAME_ERRORS = {
  CUSTOMER_NOT_FOUND: '고객을 찾을 수 없어요. 목록에서 다시 열어 주세요',
  /** 탈퇴한 계정의 이름은 고치지 않는다(30일 뒤 지운다) */
  WITHDRAWN: '그사이 탈퇴한 고객이에요. 새로고침한 뒤 확인해 주세요',
  /** 화면을 연 뒤에 손님이나 다른 운영자가 이름을 바꿨다 */
  NAME_CHANGED: '그사이 이름이 바뀌었어요. 새로고침한 뒤 다시 시도해 주세요',
  SAME_NAME: '지금 이름과 같아요. 고칠 이름을 적어 주세요',
  REASON_REQUIRED: '사유를 적어 주세요',
  REASON_TOO_LONG: `사유는 ${ADMIN_REASON_LIMIT.toLocaleString('ko-KR')}자까지 쓸 수 있어요`,
  /** 처리 기록은 지울 수 없어서 이름을 남기지 않는다 */
  NAME_IN_REASON: '사유에서 손님 이름을 빼 주세요. 기록은 지울 수 없어서 이름을 남기지 않아요',
} as const;

export type CustomerNameErrorCode = keyof typeof CUSTOMER_NAME_ERRORS;

export function customerNameFail(code: CustomerNameErrorCode) {
  return fail(code, CUSTOMER_NAME_ERRORS[code]);
}
