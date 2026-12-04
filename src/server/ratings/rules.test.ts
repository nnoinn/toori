// 이용 만족도 별점(C-508)의 순수 규칙: 별점 값, 남길 수 있는 기간, 예약의 별점 상태.
// 기댓값의 근거: docs/stage3-spec.md C-508(별 1~5개, 끝난 뒤 7일, 취소는 묻지 않음, 12/2 '7일 안에는 고칠 수 있다'), #691(노쇼·무효도 받지 않음)

import { describe, expect, it } from 'vitest';

import { RATING_WINDOW_DAYS } from '@/server/policy/ratings';

import {
  isRatingScore,
  ratingBlocker,
  ratingClosesAt,
  ratingState,
  type RatingTarget,
} from './rules';

const END = new Date('2026-11-01T11:00:00+09:00');
const CLOSES = new Date('2026-11-08T11:00:00+09:00');
const target = (extra: Partial<RatingTarget> = {}): RatingTarget => ({
  status: 'completed',
  visitResult: 'visited',
  voidedAt: null,
  endAt: END,
  score: null,
  ...extra,
});

describe('별점 값', () => {
  it('1~5 정수만 받는다', () => {
    expect([1, 2, 3, 4, 5].every(isRatingScore)).toBe(true);
    for (const value of [0, 6, 2.5, '3', null, undefined, Number.NaN]) {
      expect(isRatingScore(value)).toBe(false);
    }
  });
});

describe('별점 상태', () => {
  it('끝난 때부터 7일 전까지 남길 수 있다(끝난 시각 바로부터, 7일째 같은 시각부터는 끝)', () => {
    expect(RATING_WINDOW_DAYS).toBe(7);
    expect(ratingClosesAt(END)).toEqual(CLOSES);
    expect(ratingState(target(), new Date(END.getTime() - 1))).toEqual({ status: 'not_ended' });
    expect(ratingState(target(), END)).toEqual({ status: 'open', closesAt: CLOSES, score: null });
    expect(ratingState(target(), new Date(CLOSES.getTime() - 1))).toEqual({
      status: 'open',
      closesAt: CLOSES,
      score: null,
    });
    expect(ratingState(target(), CLOSES)).toEqual({ status: 'closed' });
  });

  it('방문 처리 전(예정)이어도 끝났으면 남길 수 있고, 취소·무효·노쇼는 받지 않는다', () => {
    expect(ratingState(target({ status: 'confirmed', visitResult: null }), END).status).toBe(
      'open',
    );
    expect(ratingState(target({ status: 'cancelled', visitResult: null }), END)).toEqual({
      status: 'none',
    });
    expect(ratingState(target({ voidedAt: END }), END)).toEqual({ status: 'none' });
    expect(ratingState(target({ visitResult: 'no_show' }), END)).toEqual({ status: 'none' });
  });

  it('남긴 별점은 7일 안에는 고칠 수 있게 open에 남긴 별과 같이 주고, 그 뒤에는 남긴 별 수만 보여 준다', () => {
    expect(ratingState(target({ score: 4 }), END)).toEqual({
      status: 'open',
      closesAt: CLOSES,
      score: 4,
    });
    expect(ratingState(target({ score: 4 }), new Date(CLOSES.getTime() - 1))).toMatchObject({
      status: 'open',
      score: 4,
    });
    expect(ratingState(target({ score: 4 }), CLOSES)).toEqual({ status: 'rated', score: 4 });
  });

  it('남긴 뒤 취소·무효·노쇼가 되면 고칠 수 없고 남긴 별 수만 보여 준다', () => {
    expect(ratingState(target({ score: 2, visitResult: 'no_show' }), END)).toEqual({
      status: 'rated',
      score: 2,
    });
    expect(ratingState(target({ score: 2, voidedAt: END }), END)).toEqual({
      status: 'rated',
      score: 2,
    });
    expect(ratingState(target({ score: 2, status: 'cancelled', visitResult: null }), END)).toEqual({
      status: 'rated',
      score: 2,
    });
  });

  it('남기거나 고칠 수 없는 이유마다 실패 코드가 있다(이미 남긴 것은 이유가 아니다)', () => {
    expect(ratingBlocker(target(), END)).toBeNull();
    expect(ratingBlocker(target({ score: 3 }), END)).toBeNull();
    expect(ratingBlocker(target(), new Date(END.getTime() - 1))).toBe('NOT_ENDED');
    expect(ratingBlocker(target(), CLOSES)).toBe('RATING_CLOSED');
    expect(ratingBlocker(target({ score: 3 }), CLOSES)).toBe('RATING_CLOSED');
    expect(ratingBlocker(target({ status: 'cancelled', visitResult: null }), END)).toBe(
      'NOT_RATABLE',
    );
    expect(ratingBlocker(target({ voidedAt: END }), END)).toBe('NOT_RATABLE');
    expect(ratingBlocker(target({ visitResult: 'no_show' }), END)).toBe('NOT_RATABLE');
  });
});
