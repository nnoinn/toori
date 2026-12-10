// 운영자 문의 답변(A-116)의 실패 코드와 화면 문구. 화면은 error.message를 그대로 보여준다. 화면과 서버 어디서나 가져올 수 있다.

import type { ResultError } from '@/lib/result';
import { INQUIRY_ANSWER_MAX } from '@/server/policy/inquiries';

export const INQUIRY_ANSWER_ERRORS = {
  /** 답변이 빈칸(줄바꿈·탭만 포함) */
  ANSWER_REQUIRED: '답변을 적어 주세요',
  /** 답변이 상한을 넘음(화면은 그 전에 입력을 멈춘다) */
  ANSWER_TOO_LONG: `답변은 ${INQUIRY_ANSWER_MAX.toLocaleString('ko-KR')}자까지 쓸 수 있어요`,
  /** 없는 문의(id 모양이 틀림 포함) */
  INQUIRY_NOT_FOUND: '문의를 찾을 수 없어요. 화면을 새로 고쳐 주세요',
  /** 이미 답변함(다른 운영자가 먼저 답변함). 답변은 한 번이라 고치지 않는다 */
  ALREADY_ANSWERED: '이미 답변한 문의예요. 화면을 새로 고쳐 주세요',
} as const;

export type InquiryAnswerErrorCode = keyof typeof INQUIRY_ANSWER_ERRORS;

export type InquiryAnswerResult<T> = { ok: true; data: T } | { ok: false; error: ResultError };

export function inquiryAnswerFail(code: InquiryAnswerErrorCode): {
  ok: false;
  error: ResultError;
} {
  return { ok: false, error: { code, message: INQUIRY_ANSWER_ERRORS[code] } };
}
