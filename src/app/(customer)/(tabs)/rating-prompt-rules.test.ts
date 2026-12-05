import { describe, expect, it } from 'vitest';

import {
  RATING_PROMPT_THANKS,
  RATING_PROMPT_THANKS_MS,
  RATING_PROMPT_TITLE,
  ratingPromptLaterText,
  ratingPromptSubtitle,
  skipsRatingPrompt,
} from './rating-prompt-rules';

const RESERVATION = '11111111-1111-4111-8111-111111111111';

describe('끝날 즈음 별점 모달 (C-508)', () => {
  // 기댓값 출처: docs/stage3-spec.md C-508 '끝날 즈음 모달' "서비스 이용은 어떠셨어요?", 모양 "샵·서비스 이름과 별 5개"
  it('제목은 명세의 질문이고, 그 아래에 샵·서비스 이름을 보여 준다', () => {
    expect(RATING_PROMPT_TITLE).toBe('서비스 이용은 어떠셨어요?');
    expect(ratingPromptSubtitle({ shopName: '샘플 헤어 중앙역점', menuName: '전체 염색' })).toBe(
      '샘플 헤어 중앙역점 · 전체 염색',
    );
  });

  it('닫아도 내 예약에서 마감 시각(한국 시각)까지 남길 수 있다고 알린다', () => {
    // 2026-12-09(수) 13:00 KST
    expect(ratingPromptLaterText(new Date('2026-12-09T04:00:00.000Z'))).toBe(
      '내 예약에서 12/9(수) 13:00까지 남길 수 있어요.',
    );
  });

  // 모양: "누르면 바로 저장하고 고맙다는 말을 잠깐 보여 준 뒤 닫힌다"
  it('저장하면 고맙다는 말을 1.5초 보여 준 뒤 닫는다', () => {
    expect(RATING_PROMPT_THANKS).toBe('고마워요! 별점을 남겼어요.');
    expect(RATING_PROMPT_THANKS_MS).toBe(1500);
  });

  it('그 예약의 상세 화면을 보고 있으면 띄우지 않고, 다른 화면이면 띄운다', () => {
    expect(skipsRatingPrompt(`/reservations/${RESERVATION}`, RESERVATION)).toBe(true);
    expect(skipsRatingPrompt('/home', RESERVATION)).toBe(false);
    expect(skipsRatingPrompt('/reservations', RESERVATION)).toBe(false);
    expect(
      skipsRatingPrompt('/reservations/22222222-2222-4222-8222-222222222222', RESERVATION),
    ).toBe(false);
    expect(skipsRatingPrompt(null, RESERVATION)).toBe(false);
  });
});
