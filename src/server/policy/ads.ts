// 광고 (A-110) 운영자 입력 정책값. 운영자 광고 관리 창과 저장 함수가 같이 쓴다.

import type { AdPlacement } from '@/db/schema/ads';

/** 제목 최대 글자 수. 그림 대체 글로도 쓰여서 짧게 둔다(🟡 12/10 강규민 제안, 사용자 확인) */
export const AD_TITLE_MAX = 30;
/** 설명 한 줄 최대 글자 수. 목록 사이 카드 자리에만 쓴다(🟡 #751 12/6 nnoinn 승인) */
export const AD_DESCRIPTION_MAX = 40;
/** 연결 링크 최대 길이(🟡) */
export const AD_LINK_MAX = 500;
/** 같은 자리 안의 순서. 0부터 이 값까지, 작을수록 먼저 보인다(🟡 12/10) */
export const AD_SORT_ORDER_MAX = 999;
/**
 * 자리마다 그림 비율(가로 ÷ 세로). 배너 세 자리는 3:1이고, 목록 사이 카드는 매물 카드 그림과 같은 정사각형이다
 * (12/10 nnoinn, #822·#823). 운영자가 보이는 영역을 이 비율로 고르므로 새로 넣는 그림은 늘 이 비율이다(#1078)
 */
export const AD_IMAGE_RATIOS = {
  home_banner: 3,
  list_card: 1,
  dashboard_banner: 3,
  owner_benefit: 3,
} as const satisfies Record<AdPlacement, number>;
/** 고른 영역을 다시 그려 저장하는 크기(위 비율과 같은 모양, 🟡 12/10). 창과 목록에 규격으로도 보인다 */
export const AD_IMAGE_SIZES = {
  home_banner: { width: 1200, height: 400 },
  list_card: { width: 600, height: 600 },
  dashboard_banner: { width: 1200, height: 400 },
  owner_benefit: { width: 1200, height: 400 },
} as const satisfies Record<AdPlacement, { width: number; height: number }>;
/** 원래 그림의 긴 변(px). 배너 너비의 두 배라서 절반만 골라도 흐려지지 않는다(12/25 강규민 확인, #1078) */
export const AD_IMAGE_SOURCE_LONG_SIDE = 2400;
/** 광고 그림을 다시 그릴 때의 JPG 품질. 광고는 글자가 많아서 샵 사진(0.85)보다 높다(12/25 강규민 확인, #1078) */
export const AD_IMAGE_QUALITY = 0.92;
/** 새 광고 창의 기간 기본값(시작은 지금, 끝은 이만큼 뒤, 🟡 12/10). 운영자가 바꿀 수 있다 */
export const AD_DEFAULT_DAYS = 30;
