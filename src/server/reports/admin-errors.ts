// 운영자 신고 처리(A-111)의 실패 코드와 화면 문구. 화면은 error.message를 그대로 보여준다. 화면과 서버 어디서나 가져올 수 있다.

import type { ResultError } from '@/lib/result';
import { ADMIN_REASON_LIMIT } from '@/server/policy/admin';

export const REPORT_HANDLE_ERRORS = {
  /** 사유가 빈칸(공백만 포함) */
  REASON_REQUIRED: '사유를 적어 주세요',
  /** 사유가 상한을 넘음(화면은 그 전에 입력을 멈춘다) */
  REASON_TOO_LONG: `사유는 ${ADMIN_REASON_LIMIT.toLocaleString('ko-KR')}자까지 쓸 수 있어요`,
  /** 대상 모양이 틀림, 처리 결과가 목록에 없음 */
  TARGET_NOT_FOUND: '신고 대상을 찾을 수 없어요. 화면을 새로 고쳐 주세요',
  /** 화면에서 본 신고 가운데 확인 중인 것이 없음(다른 운영자가 먼저 처리함) */
  NOTHING_OPEN: '이미 처리한 신고예요. 화면을 새로 고쳐 주세요',
} as const;

export type ReportHandleErrorCode = keyof typeof REPORT_HANDLE_ERRORS;

export type ReportHandleResult<T> = { ok: true; data: T } | { ok: false; error: ResultError };

export function reportHandleFail(code: ReportHandleErrorCode): { ok: false; error: ResultError } {
  return { ok: false, error: { code, message: REPORT_HANDLE_ERRORS[code] } };
}
