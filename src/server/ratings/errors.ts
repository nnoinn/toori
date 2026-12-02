// 이용 만족도 별점(C-508, 연결 23 #691)의 실패 코드와 화면 문구. 화면은 error.message를 그대로 보여준다. 화면과 서버 어디서나 가져올 수 있다.

import type { ResultError } from '@/lib/result';
import { RATING_WINDOW_DAYS } from '@/server/policy/ratings';

export const RATING_ERRORS = {
  /** 별점이 1~5 정수가 아님 */
  INVALID_SCORE: '별을 1~5개 중에서 골라 주세요',
  /** 없거나 내 예약이 아님 */
  RESERVATION_NOT_FOUND: '예약을 찾을 수 없어요',
  /** 서비스가 아직 끝나지 않음 */
  NOT_ENDED: '서비스가 끝난 뒤에 남길 수 있어요',
  /** 끝난 뒤 RATING_WINDOW_DAYS일이 지남 */
  RATING_CLOSED: `별점은 서비스가 끝나고 ${RATING_WINDOW_DAYS}일 안에 남길 수 있어요`,
  /** 취소·무효·노쇼 예약 */
  NOT_RATABLE: '이 예약에는 별점을 남길 수 없어요',
  /** 이미 남김(예약 하나에 한 번) */
  ALREADY_RATED: '이미 별점을 남겼어요',
} as const;

export type RatingErrorCode = keyof typeof RATING_ERRORS;

export type RatingResult<T> = { ok: true; data: T } | { ok: false; error: ResultError };

export function ratingFail(code: RatingErrorCode): { ok: false; error: ResultError } {
  return { ok: false, error: { code, message: RATING_ERRORS[code] } };
}
