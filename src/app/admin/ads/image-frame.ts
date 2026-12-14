// 운영자 광고 화면(A-110 ②)의 그림 틀 비율. Tailwind가 찾을 수 있게 클래스 이름을 그대로 적는다.
// 정책 비율(AD_IMAGE_RATIOS)과 같은지는 image-frame.test.ts가 본다.

import type { AdPlacement } from '@/db/schema/ads';

/** 자리마다 그림 틀 비율 클래스(배너 3:1, 목록 사이 카드 정사각형) */
export const AD_IMAGE_FRAME_CLASSES: Record<AdPlacement, string> = {
  home_banner: 'aspect-[3/1]',
  list_card: 'aspect-square',
  dashboard_banner: 'aspect-[3/1]',
  owner_benefit: 'aspect-[3/1]',
};
