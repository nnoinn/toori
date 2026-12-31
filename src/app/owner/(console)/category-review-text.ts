// 업종을 바꿔 입점 심사를 다시 받을 때의 문구와 판단 (A-115 '업종을 바꾸면 다시 심사', AIREVIEW-13, 12/25 nnoinn).
// 확인 창·저장 뒤 안내(settings/shop)와 대시보드·매물 등록의 승인 대기 안내가 같이 쓴다.
// 심사 결과를 미리 말하지 않는다. 바로 승인될 수도, 운영자가 확인할 수도 있다.

import type { ShopReviewStatus } from '@/server/shops';

/** 업종을 바꾸기 전 확인 창에 보여 줄 줄. 반려된 샵은 [고쳐서 다시 신청하기]를 누를 때 심사하므로 메뉴만 알린다 */
export function categoryChangeNotices(status: ShopReviewStatus['status']): string[] {
  const menus = '등록한 메뉴가 모두 초기화돼요';
  if (status === 'rejected') return [menus];
  return [
    menus,
    '새 업종으로 입점 심사를 다시 받아요',
    '승인될 때까지 손님에게 샵이 보이지 않고 매물을 올릴 수 없어요',
  ];
}

/** 업종을 바꿔 저장한 뒤 [저장] 옆 안내 */
export function categoryChangedMessage({
  resetMenus,
  reviewAgain,
}: {
  resetMenus: number;
  reviewAgain: boolean;
}): string {
  return [
    '업종을 바꿨어요.',
    resetMenus > 0 ? `메뉴 ${resetMenus}개를 초기화했어요.` : null,
    reviewAgain ? '입점 심사를 다시 받고 있어요. 결과는 알림으로 알려 드려요.' : null,
    '새 업종에 맞는 메뉴를 등록해 주세요',
  ]
    .filter((line) => line !== null)
    .join(' ');
}

/** 승인된 뒤 업종을 바꿔서 다시 심사받는 중인지. 처음 신청과 반려된 샵은 아니다 */
export function isReviewedAgain(
  review: Pick<ShopReviewStatus, 'status' | 'categoryBefore'>,
): boolean {
  return review.status === 'pending' && review.categoryBefore !== null;
}
