// 운영자 광고 관리(A-110 ②)의 이름·문구·비율 확인. 운영자 화면(창 포함)과 저장 함수가 같이 쓴다.
// 화면('use client')에서도 가져오므로 DB·서버 전용 파일을 가져오지 않는다(타입만).

import type { AccountType } from '@/db/schema/accounts';
import type { AdPlacement } from '@/db/schema/ads';
import {
  AD_DESCRIPTION_MAX,
  AD_IMAGE_EXAMPLE_SIZES,
  AD_IMAGE_RATIO_TOLERANCE,
  AD_IMAGE_RATIOS,
  AD_SORT_ORDER_MAX,
  AD_TITLE_MAX,
} from '@/server/policy/ads';

/** 자리마다 보는 대상(AD_PLACEMENTS와 같다. 같은지는 admin-rules.test.ts가 본다) */
export const AD_PLACEMENT_AUDIENCE: Record<AdPlacement, AccountType> = {
  home_banner: 'customer',
  list_card: 'customer',
  dashboard_banner: 'owner',
  owner_benefit: 'owner',
};

/** 운영자 화면에 보일 자리 이름 */
export const AD_PLACEMENT_LABELS: Record<AdPlacement, string> = {
  home_banner: '고객 홈 배너',
  list_card: '고객 목록 사이 카드',
  dashboard_banner: '원장님 대시보드 배너',
  owner_benefit: '원장님 사장님 혜택',
};

/** 설명 한 줄을 쓰는 자리. 배너 자리는 그림만이라 설명을 저장하지 않는다(#751 12/5) */
export const AD_DESCRIPTION_PLACEMENTS: readonly AdPlacement[] = ['list_card'];

/** 광고 상태: 꺼짐 / 시작 전 / 보이는 중 / 끝남 */
export type AdState = 'off' | 'scheduled' | 'live' | 'ended';

export const AD_STATE_LABELS: Record<AdState, string> = {
  live: '보이는 중',
  scheduled: '시작 전',
  ended: '끝남',
  off: '꺼짐',
};

export type AdInputProblem =
  'PLACEMENT' | 'IMAGE' | 'TITLE' | 'DESCRIPTION' | 'LINK' | 'PERIOD' | 'SORT_ORDER';

/** 입력이 틀렸을 때 창에 보일 문구 */
export const AD_INPUT_MESSAGES: Record<AdInputProblem, string> = {
  PLACEMENT: '자리를 골라 주세요',
  IMAGE: '광고 그림을 올려 주세요',
  TITLE: `제목을 1~${AD_TITLE_MAX}자로 적어 주세요`,
  DESCRIPTION: `설명은 ${AD_DESCRIPTION_MAX}자까지 적을 수 있어요`,
  LINK: 'https로 시작하는 연결 링크를 적어 주세요',
  PERIOD: '끝나는 때를 시작보다 뒤로 정해 주세요',
  SORT_ORDER: `순서는 0~${AD_SORT_ORDER_MAX} 숫자로 적어 주세요`,
};

/** 그림 모양 이름: 비율이 1이면 정사각형, 아니면 '3:1'처럼 */
function shapeLabel(placement: AdPlacement): string {
  const ratio = AD_IMAGE_RATIOS[placement];
  return ratio === 1 ? '정사각형' : `${ratio}:1`;
}

/** 창의 그림 칸 아래 안내: 자리마다 그림 모양이 다르다는 것 */
export const AD_IMAGE_SHAPES_TEXT = `그림 모양은 자리마다 달라요. 배너 자리는 ${shapeLabel('home_banner')}, 목록 사이 카드는 매물 카드처럼 ${shapeLabel('list_card')}이에요.`;

/** 자리의 그림 규격: '3:1, 예: 1200×400', '정사각형, 예: 600×600'. 창의 그림 칸과 광고 목록의 자리 이름 옆에 쓴다 */
export function adImageGuide(placement: AdPlacement): string {
  const { width, height } = AD_IMAGE_EXAMPLE_SIZES[placement];
  return `${shapeLabel(placement)}, 예: ${width}×${height}`;
}

/** 새 광고 창의 자리 고르기 한 줄. 고르기 전에도 규격을 견줄 수 있게 자리마다 적는다(회의 수정사항, #1075) */
export function adPlacementOptionText(placement: AdPlacement): string {
  return `${AD_PLACEMENT_LABELS[placement]} (${adImageGuide(placement)})`;
}

/** 그림 비율이 자리 비율에서 벗어났을 때 창에 보일 경고 */
export function adImageRatioWarning(placement: AdPlacement): string {
  return `그림이 ${shapeLabel(placement)}이 아니에요. 화면에서 위아래나 양옆이 잘려 보일 수 있어요.`;
}

/** 그림 비율이 그 자리 비율(배너 3:1, 목록 사이 카드 정사각형)에서 벗어났는지(창에 경고만, 저장은 막지 않는다) */
export function isAdImageRatioOff(placement: AdPlacement, width: number, height: number): boolean {
  if (!(width > 0 && height > 0)) return false;
  return Math.abs(width / height - AD_IMAGE_RATIOS[placement]) > AD_IMAGE_RATIO_TOLERANCE;
}
