// 문의하기(C-109·S-413, 연결 31 #719)의 실패 코드와 화면 문구. 화면은 error.message를 그대로 보여준다. 화면과 서버 어디서나 가져올 수 있다.

import type { ResultError } from '@/lib/result';
import { INQUIRY_BODY_MAX, INQUIRY_PHOTO_MAX } from '@/server/policy/inquiries';

/** INVALID_INPUT의 문구(무엇이 틀렸는지에 따라 다르다) */
export const INQUIRY_INPUT_MESSAGES = {
  CATEGORY: '문의 유형을 골라 주세요',
  BODY_REQUIRED: '내용을 적어 주세요',
  BODY_TOO_LONG: `${INQUIRY_BODY_MAX.toLocaleString('ko-KR')}자까지 쓸 수 있어요`,
  TOO_MANY_PHOTOS: `사진은 ${INQUIRY_PHOTO_MAX}장까지 올릴 수 있어요`,
} as const;

export type InquiryInputProblem = keyof typeof INQUIRY_INPUT_MESSAGES;

export const INQUIRY_ERRORS = {
  /** 유형이 그 계정 목록에 없음, 내용이 빈칸이거나 너무 긺, 사진이 너무 많음. 문구는 INQUIRY_INPUT_MESSAGES */
  INVALID_INPUT: INQUIRY_INPUT_MESSAGES.CATEGORY,
  /** 사진 경로가 내 폴더가 아니거나 파일이 없거나 이미 다른 문의에 붙었음 */
  INVALID_PATH: '올린 파일을 다시 올려 주세요',
  /** 화면이 넘긴 계정(쓰기 창을 연 계정)과 지금 로그인한 계정이 다름. 쓰는 동안 다른 탭에서 계정을 바꾼 경우(#719) */
  ACCOUNT_CHANGED: '계정이 바뀌었어요. 새로 고친 뒤 다시 보내 주세요',
  /** 없는 예약, 남의 예약(원장님은 남의 샵 예약) */
  RESERVATION_NOT_FOUND: '그 예약을 찾을 수 없어요',
  /** 없는 문의, 남의 문의 */
  INQUIRY_NOT_FOUND: '문의를 찾을 수 없어요',
  /** 그 밖의 저장 오류 */
  SAVE_FAILED: '문의를 보내지 못했어요. 잠시 후 다시 시도해 주세요',
} as const;

export type InquiryErrorCode = keyof typeof INQUIRY_ERRORS;

export type InquiryResult<T> = { ok: true; data: T } | { ok: false; error: ResultError };

export function inquiryFail(
  code: InquiryErrorCode,
  message: string = INQUIRY_ERRORS[code],
): { ok: false; error: ResultError } {
  return { ok: false, error: { code, message } };
}
