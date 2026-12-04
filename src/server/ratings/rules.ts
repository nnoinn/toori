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
 * 내 예약 상세의 별점 칸 상태(12/2 nnoinn: 누르면 바로 저장, 7일 안에는 다른 별을 눌러 고친다).
 * - open: 지금 누를 수 있음(closesAt 전까지). score는 이미 남긴 별(없으면 null)이고, 누르면 고친다
 * - rated: 남겼지만 이제 고칠 수 없음(7일이 지났거나, 남긴 뒤 취소·무효·노쇼가 됨). 남긴 별 수만 보여 준다
 * - not_ended: 서비스가 아직 끝나지 않음
 * - closed: 남기지 않고 끝난 뒤 7일이 지남
 * - none: 취소·무효·노쇼라 받지 않는다(남긴 별이 없을 때)
 */
export type RatingState =
  | { status: 'open'; closesAt: Date; score: number | null }
  | { status: 'rated'; score: number }
  | { status: 'closed' | 'not_ended' | 'none' };

/** 별점을 남기거나 고칠 수 없는 이유의 실패 코드 */
export type RatingBlockerCode = Extract<
  RatingErrorCode,
  'NOT_RATABLE' | 'NOT_ENDED' | 'RATING_CLOSED'
>;

/** 지금 별점을 남기거나 고칠 수 없는 이유. 남기거나 고칠 수 있으면 null */
export function ratingBlocker(target: RatingTarget, now: Date): RatingBlockerCode | null {
  if (
    target.status === 'cancelled' ||
    target.voidedAt !== null ||
    target.visitResult === 'no_show'
  ) {
    return 'NOT_RATABLE';
  }
  if (now.getTime() < target.endAt.getTime()) return 'NOT_ENDED';
  if (now.getTime() >= ratingClosesAt(target.endAt).getTime()) return 'RATING_CLOSED';
  return null;
}

/** 예약 하나의 별점 상태. 남긴 별이 있으면 고칠 수 있는 동안 open, 그 뒤에는 rated다 */
export function ratingState(target: RatingTarget, now: Date): RatingState {
  switch (ratingBlocker(target, now)) {
    case null:
      return { status: 'open', closesAt: ratingClosesAt(target.endAt), score: target.score };
    case 'NOT_ENDED':
      return { status: 'not_ended' };
    case 'RATING_CLOSED':
      return target.score === null
        ? { status: 'closed' }
        : { status: 'rated', score: target.score };
    case 'NOT_RATABLE':
      return target.score === null ? { status: 'none' } : { status: 'rated', score: target.score };
  }
}
