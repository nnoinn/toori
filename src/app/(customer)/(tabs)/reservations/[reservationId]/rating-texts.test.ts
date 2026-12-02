import { describe, expect, it } from 'vitest';

import { RATING_ERRORS, type RatingErrorCode } from '@/server/ratings/errors';

import {
  filledStars,
  isFinalRatingFailure,
  RATED_TITLE,
  ratedScoreText,
  RATING_PRIVACY_NOTE,
  RATING_QUESTION,
  RATING_REGION_LABEL,
  RATING_SAVED,
  RATING_SCORES,
  RATING_SUBMIT_FAILED,
  ratingDeadlineText,
  ratingStarLabel,
  showsRatingCard,
} from './rating-texts';

describe('내 예약 상세의 별점 칸 (C-508)', () => {
  // 기댓값 출처: docs/stage3-spec.md C-508 "별 1~5개로 고른다(1개 단위)"
  it('별은 1~5개 중에서 1개 단위로 고르고, 별마다 "별 N개"로 읽는다', () => {
    expect(RATING_SCORES).toEqual([1, 2, 3, 4, 5]);
    expect(RATING_SCORES.map(ratingStarLabel)).toEqual([
      '별 1개',
      '별 2개',
      '별 3개',
      '별 4개',
      '별 5개',
    ]);
  });

  it('남긴 별점은 별 5개 중 몇 개인지로 읽는다', () => {
    expect(ratedScoreText(4)).toBe('별 5개 중 4개');
    expect(ratedScoreText(1)).toBe('별 5개 중 1개');
  });

  it('마감 시각은 한국 시각으로 안내한다', () => {
    // 2026-12-09(수) 15:00 KST
    expect(ratingDeadlineText(new Date('2026-12-09T06:00:00.000Z'))).toBe(
      '12/9(수) 15:00까지 남길 수 있어요.',
    );
  });

  // 12/2 정찬형 #691: open이면 별 고르기, rated면 남긴 별점, closed·not_ended·none이면 칸 없음
  it('남길 수 있거나 이미 남겼을 때만 칸을 두고, 기간 지남·아직 안 끝남·해당 없음이면 칸이 없다', () => {
    expect(showsRatingCard({ status: 'open', closesAt: new Date('2026-12-09T06:00:00Z') })).toBe(
      true,
    );
    expect(showsRatingCard({ status: 'rated', score: 3 })).toBe(true);
    expect(showsRatingCard({ status: 'closed' })).toBe(false);
    expect(showsRatingCard({ status: 'not_ended' })).toBe(false);
    expect(showsRatingCard({ status: 'none' })).toBe(false);
  });

  it('PC에서 마우스를 올린 별이 있으면 그 별까지, 없으면 고른 별까지 채운다', () => {
    expect(filledStars(null, null)).toBe(0);
    expect(filledStars(3, null)).toBe(3);
    expect(filledStars(null, 2)).toBe(2);
    expect(filledStars(4, 2)).toBe(2);
    expect(filledStars(2, 5)).toBe(5);
  });

  it('다시 눌러도 결과가 같은 실패면 [남기기]를 잠그고, 별을 잘못 보낸 것과 로그인 실패는 다시 할 수 있다', () => {
    const final: RatingErrorCode[] = [
      'ALREADY_RATED',
      'RATING_CLOSED',
      'NOT_ENDED',
      'NOT_RATABLE',
      'RESERVATION_NOT_FOUND',
    ];
    for (const code of final) expect(isFinalRatingFailure(code), code).toBe(true);
    expect(isFinalRatingFailure('INVALID_SCORE')).toBe(false);
    expect(isFinalRatingFailure('UNAUTHENTICATED')).toBe(false);
    // 서버 실패 코드 가운데 다시 할 수 있는 것은 INVALID_SCORE뿐이다(새 코드가 생기면 여기서 알 수 있다)
    expect(Object.keys(RATING_ERRORS).filter((code) => !isFinalRatingFailure(code))).toEqual([
      'INVALID_SCORE',
    ]);
  });

  it('칸 문구: 알림과 같은 질문(오늘 뺌), 남긴 뒤 제목, 원장님·다른 손님에게 보이지 않는다는 안내', () => {
    expect(RATING_REGION_LABEL).toBe('별점');
    expect(RATING_QUESTION).toBe('이용하신 서비스는 어떠셨어요?');
    expect(RATED_TITLE).toBe('남긴 별점');
    expect(RATING_PRIVACY_NOTE).toBe('별점은 원장님과 다른 손님에게 보이지 않아요.');
    expect(RATING_SAVED).toBe('별점을 남겼어요.');
    expect(RATING_SUBMIT_FAILED).toBe('남기지 못했어요. 잠시 후 다시 시도해 주세요');
  });
});
