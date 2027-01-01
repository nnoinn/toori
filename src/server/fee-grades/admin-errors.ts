// 운영자의 수수료 등급 바꾸기(A-118)의 실패 코드와 화면 문구. 화면과 서버 어디서나 가져올 수 있다.

import { fail } from '@/lib/result';
import { ADMIN_REASON_LIMIT } from '@/server/policy/admin';

export const FEE_GRADE_ERRORS = {
  SHOP_NOT_FOUND: '샵을 찾을 수 없어요',
  /** 한 번도 승인되지 않은 샵에는 등급이 없다 */
  SHOP_NOT_APPROVED: '입점 승인을 받은 뒤에 등급을 줄 수 있어요',
  SHOP_WITHDRAWN: '탈퇴한 샵의 등급은 바꿀 수 없어요',
  GRADE_REQUIRED: '등급을 골라 주세요',
  LAST_DAY_REQUIRED: '우수 혜택의 마지막 날을 골라 주세요',
  LAST_DAY_PASSED: '마지막 날은 오늘이나 그 뒤로 골라 주세요',
  /** 등급을 끝낼 때 원장님에게 보여 줄 사유를 목록에서 고르지 않음(#489) */
  CODE_REQUIRED: '원장님에게 보여 줄 사유를 골라 주세요',
  REASON_REQUIRED: '사유를 적어 주세요',
  REASON_TOO_LONG: `사유는 ${ADMIN_REASON_LIMIT.toLocaleString('ko-KR')}자까지 쓸 수 있어요`,
  /** 창을 연 뒤에 다른 운영자나 예약 작업이 등급을 바꿨거나, 우수가 끝났거나, 앞에서 누른 것이 이미 저장됐다 */
  GRADE_CHANGED: '그 사이 등급이 바뀌었어요. 창을 닫고 지금 등급을 확인해 주세요',
  SAME_GRADE: '지금과 같은 등급이에요',
  /** 파트너는 계속 0%라서 끝나는 날이 있는 우수로 바꾸면 손해다(1/1 강규민) */
  PARTNER_TO_EXCELLENT: '파트너는 계속 플랫폼 수수료를 받지 않아서 우수로 바꿀 수 없어요',
} as const;

export type FeeGradeErrorCode = keyof typeof FEE_GRADE_ERRORS;

export function feeGradeFail(code: FeeGradeErrorCode) {
  return fail(code, FEE_GRADE_ERRORS[code]);
}
