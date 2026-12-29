// 입점 승인 전 샵에서 매물 등록 화면을 열었을 때의 안내 (S-102, S-415, #1034 96번).
// 역할마다 할 수 있는 일이 달라서 문구와 버튼을 나눈다: 매장 설정은 원장님·매니저만, 다시 신청은 원장님만 한다.

import type { ShopActorRole } from '@/db/schema/members';
import type { ShopReviewStatus } from '@/server/shops';
import { SHOP_STATUS_LABELS } from '@/server/shops/status';

import { isReviewedAgain } from '../category-review-text';

type Guide = { description: string; action: { href: string; label: string } };

const SETTINGS = { href: '/owner/settings', label: '매장 설정으로' };
const DASHBOARD = { href: '/owner', label: '대시보드로' };
/** 대시보드의 반려 안내와 같은 버튼 */
const APPLY_AGAIN = {
  href: '/owner/settings/business',
  label: '사업자 정보 고치고 다시 신청하기',
};

export function notApprovedGuide(
  review: Pick<ShopReviewStatus, 'status' | 'rejectionReason' | 'categoryBefore'>,
  role: ShopActorRole,
): Guide {
  if (review.status === 'rejected') {
    const reason = `사유: ${review.rejectionReason ?? '-'}`;
    return role === 'owner'
      ? { description: `입점 신청이 반려됐어요. ${reason}`, action: APPLY_AGAIN }
      : {
          description: `입점 신청이 반려됐어요. 원장님이 사업자 정보를 고쳐 다시 신청해야 해요. ${reason}`,
          action: DASHBOARD,
        };
  }
  const again = isReviewedAgain(review);
  const now = again
    ? '업종을 바꿔서 입점 심사를 다시 받고 있어요.'
    : `지금은 ${SHOP_STATUS_LABELS[review.status]} 상태예요.`;
  if (role === 'designer') return { description: now, action: DASHBOARD };
  return {
    description: `${now} 기다리는 동안 ${again ? '새 업종의 메뉴를' : '샵 정보와 메뉴를'} 먼저 등록해 주세요.`,
    action: SETTINGS,
  };
}
