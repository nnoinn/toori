// 신고(C-311, 연결 23 #684)의 실패 코드와 화면 문구. 화면은 error.message를 그대로 보여준다. 화면과 서버 어디서나 가져올 수 있다.

import type { ResultError } from '@/lib/result';
import { REPORT_MEMO_LIMIT } from '@/server/policy/reports';

/** INVALID_INPUT의 문구(무엇이 틀렸는지에 따라 다르다) */
export const REPORT_INPUT_MESSAGES = {
  REASON: '신고 사유를 골라 주세요',
  MEMO_REQUIRED: '기타는 내용을 적어 주세요',
  MEMO_TOO_LONG: `${REPORT_MEMO_LIMIT.toLocaleString('ko-KR')}자까지 쓸 수 있어요`,
} as const;

export type ReportInputProblem = keyof typeof REPORT_INPUT_MESSAGES;

export const REPORT_ERRORS = {
  /** 사유가 목록에 없음, 기타인데 메모가 빈칸, 메모가 상한을 넘음. 문구는 REPORT_INPUT_MESSAGES */
  INVALID_INPUT: REPORT_INPUT_MESSAGES.REASON,
  /** 없는 대상, 그 고객이 볼 수 없는 대상. 샵이면 문구가 다르다(TARGET_NOT_FOUND_SHOP) */
  TARGET_NOT_FOUND: '지금은 신고할 수 없는 매물이에요',
  /** 같은 고객이 같은 대상을 이미 신고함(처리된 뒤에도 다시 신고할 수 없다) */
  ALREADY_REPORTED: '이미 신고했어요. 투리가 확인하고 있어요',
  /** 그 밖의 저장 오류 */
  SAVE_FAILED: '신고를 저장하지 못했어요. 잠시 후 다시 시도해 주세요',
} as const;

/** 샵 신고의 TARGET_NOT_FOUND 문구 */
export const TARGET_NOT_FOUND_SHOP = '지금은 신고할 수 없는 샵이에요';

export type ReportErrorCode = keyof typeof REPORT_ERRORS;

export type ReportResult<T> = { ok: true; data: T } | { ok: false; error: ResultError };

export function reportFail(
  code: ReportErrorCode,
  message: string = REPORT_ERRORS[code],
): { ok: false; error: ResultError } {
  return { ok: false, error: { code, message } };
}
