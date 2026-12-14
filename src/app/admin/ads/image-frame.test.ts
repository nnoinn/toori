// 운영자 광고 화면의 그림 틀이 자리 비율(정책값)과 같은지
// 기댓값의 근거: 12/10 nnoinn(#823 리뷰, #822) 배너 3:1, 목록 사이 카드는 매물 카드 그림과 같은 정사각형

import { describe, expect, it } from 'vitest';

import { AD_IMAGE_RATIOS } from '@/server/policy/ads';

import { AD_IMAGE_FRAME_CLASSES } from './image-frame';

/** 'aspect-square' → 1, 'aspect-[3/1]' → 3 */
function ratioOf(className: string): number {
  if (className === 'aspect-square') return 1;
  const match = className.match(/^aspect-\[(\d+)\/(\d+)\]$/);
  if (!match) throw new Error(`비율 클래스가 아니에요: ${className}`);
  return Number(match[1]) / Number(match[2]);
}

describe('광고 그림 틀', () => {
  it('자리마다 정책 비율과 같은 틀을 쓴다(목록 사이 카드는 정사각형, 배너는 3:1)', () => {
    expect(AD_IMAGE_FRAME_CLASSES.list_card).toBe('aspect-square');
    expect(AD_IMAGE_FRAME_CLASSES.home_banner).toBe('aspect-[3/1]');
    for (const [placement, ratio] of Object.entries(AD_IMAGE_RATIOS)) {
      expect(ratioOf(AD_IMAGE_FRAME_CLASSES[placement as keyof typeof AD_IMAGE_RATIOS])).toBe(
        ratio,
      );
    }
  });
});
