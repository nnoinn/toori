import { describe, expect, it } from 'vitest';

import type { ShopReviewStatus } from '@/server/shops';

import { notApprovedGuide } from './not-approved-guide';

const pending: Pick<ShopReviewStatus, 'status' | 'rejectionReason' | 'categoryBefore'> = {
  status: 'pending',
  rejectionReason: null,
  categoryBefore: null,
};
const again = { ...pending, categoryBefore: 'hair' as const };
const rejected = { ...pending, status: 'rejected' as const, rejectionReason: '사진이 흐려요' };

const SETTINGS = { href: '/owner/settings', label: '매장 설정으로' };
const DASHBOARD = { href: '/owner', label: '대시보드로' };

describe('입점 승인 전 매물 등록 화면의 안내', () => {
  it('승인을 기다리는 동안 원장님·매니저에게는 먼저 등록할 것과 [매장 설정으로]를 보여 준다', () => {
    for (const role of ['owner', 'manager'] as const) {
      expect(notApprovedGuide(pending, role), role).toEqual({
        description:
          '지금은 승인 대기 상태예요. 기다리는 동안 샵 정보와 메뉴를 먼저 등록해 주세요.',
        action: SETTINGS,
      });
      expect(notApprovedGuide(again, role), role).toEqual({
        description:
          '업종을 바꿔서 입점 심사를 다시 받고 있어요. 기다리는 동안 새 업종의 메뉴를 먼저 등록해 주세요.',
        action: SETTINGS,
      });
    }
  });

  it('디자이너에게는 할 수 없는 샵 정보·메뉴 등록을 시키지 않고 [대시보드로]를 보여 준다', () => {
    expect(notApprovedGuide(pending, 'designer')).toEqual({
      description: '지금은 승인 대기 상태예요.',
      action: DASHBOARD,
    });
    expect(notApprovedGuide(again, 'designer')).toEqual({
      description: '업종을 바꿔서 입점 심사를 다시 받고 있어요.',
      action: DASHBOARD,
    });
  });

  it('반려되면 사유와 함께 원장님에게는 다시 신청하는 버튼을, 매니저·디자이너에게는 원장님이 할 일이라고 알린다', () => {
    expect(notApprovedGuide(rejected, 'owner')).toEqual({
      description: '입점 신청이 반려됐어요. 사유: 사진이 흐려요',
      action: { href: '/owner/settings/business', label: '사업자 정보 고치고 다시 신청하기' },
    });
    for (const role of ['manager', 'designer'] as const) {
      expect(notApprovedGuide(rejected, role), role).toEqual({
        description:
          '입점 신청이 반려됐어요. 원장님이 사업자 정보를 고쳐 다시 신청해야 해요. 사유: 사진이 흐려요',
        action: DASHBOARD,
      });
    }
  });
});
