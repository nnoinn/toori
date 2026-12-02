// 이용 만족도 별점(C-508, 연결 23 #691)의 순수 규칙: 별점 값, 남길 수 있는 기간, 예약의 별점 상태.
// DB를 쓰지 않아서 화면('use client')에서도 가져다 쓴다. DB 스키마에서는 타입만 가져온다(12/1 #689).

import type { ReservationStatus, VisitResult } from '@/db/schema/payments';
import { RATING_SCORE_MAX, RATING_SCORE_MIN, RATING_WINDOW_DAYS } from '@/server/policy/ratings';

import type { RatingErrorCode } from './errors';

const DAY_MS = 24 * 60 * 60 * 1000;

/** 별점 값이 1~5 정수인지 */
export function isRatingScore(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= RATING_SCORE_MIN &&
    value <= RATING_SCORE_MAX
  );
}

/** 별점을 남길 수 있는 마지막 시각(서비스가 끝나는 시각 + RATING_WINDOW_DAYS일). 이 시각부터는 남길 수 없다 */
export function ratingClosesAt(endAt: Date): Date {
  return new Date(endAt.getTime() + RATING_WINDOW_DAYS * DAY_MS);
}

/** 별점 상태를 정하는 데 쓰는 예약 값 */
export type RatingTarget = {
  status: ReservationStatus;
  visitResult: VisitResult | null;
  voidedAt: Date | null;
  /** 서비스가 끝나는 시각(시작 + 소요 시간 = 매물 끝나는 시각) */
  endAt: Date;
  /** 이미 남긴 별점. 없으면 null */
  score: number | null;
};

/**
 * 내 예약 상세의 별점 칸 상태.
 * - none: 취소·무효·노쇼라 받지 않는다
 * - rated: 이미 남김(별 수)
 * - not_ended: 서비스가 아직 끝나지 않음
 * - open: 지금 남길 수 있음(closesAt 전까지)
 * - closed: 끝난 뒤 7일이 지남
 */
export type RatingState =
  | { status: 'open'; closesAt: Date }
  | { status: 'rated'; score: number }
  | { status: 'closed' | 'not_ended' | 'none' };

/** 예약 하나의 별점 상태. 이미 남겼으면 기간과 상관없이 rated다 */
export function ratingState(target: RatingTarget, now: Date): RatingState {
  if (target.score !== null) return { status: 'rated', score: target.score };
  if (
    target.status === 'cancelled' ||
    target.voidedAt !== null ||
    target.visitResult === 'no_show'
  ) {
    return { status: 'none' };
  }
  if (now.getTime() < target.endAt.getTime()) return { status: 'not_ended' };
  const closesAt = ratingClosesAt(target.endAt);
  if (now.getTime() >= closesAt.getTime()) return { status: 'closed' };
  return { status: 'open', closesAt };
}

/** 저장할 수 없는 상태의 실패 코드. 남길 수 있으면 null */
export function ratingBlocker(state: RatingState): RatingErrorCode | null {
  switch (state.status) {
    case 'open':
      return null;
    case 'rated':
      return 'ALREADY_RATED';
    case 'not_ended':
      return 'NOT_ENDED';
    case 'closed':
      return 'RATING_CLOSED';
    case 'none':
      return 'NOT_RATABLE';
  }
}
