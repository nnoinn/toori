// 업종을 바꿔 입점 심사를 다시 받을 때의 문구(AIREVIEW-13). 기댓값은 docs/stage3-spec.md A-115 '업종을 바꾸면 다시 심사'에서 가져온다

import { describe, expect, it } from 'vitest';

import {
  categoryChangedMessage,
  categoryChangeNotices,
  isReviewedAgain,
} from './category-review-text';

describe('categoryChangeNotices', () => {
  it('승인됐거나 승인을 기다리는 샵에는 메뉴 초기화, 다시 심사, 승인될 때까지 막히는 것을 모두 알린다', () => {
    for (const status of ['approved', 'pending'] as const) {
      const text = categoryChangeNotices(status).join(' / ');
      expect(text, status).toContain('메뉴가 모두 초기화돼요');
      expect(text, status).toContain('입점 심사를 다시 받아요');
      expect(text, status).toContain('손님에게 샵이 보이지 않고 매물을 올릴 수 없어요');
    }
  });

  it('반려된 샵은 다시 신청할 때 심사하므로 메뉴 초기화만 알린다', () => {
    const notices = categoryChangeNotices('rejected');
    expect(notices).toHaveLength(1);
    expect(notices[0]).toContain('메뉴가 모두 초기화돼요');
  });
});

describe('categoryChangedMessage', () => {
  it('다시 심사하면 결과를 알림으로 알려 준다고 하고, 심사하지 않으면 심사 이야기를 하지 않는다', () => {
    const again = categoryChangedMessage({ resetMenus: 6, reviewAgain: true });
    expect(again).toContain('메뉴 6개를 초기화했어요');
    expect(again).toContain('입점 심사를 다시 받고 있어요. 결과는 알림으로 알려 드려요');
    expect(categoryChangedMessage({ resetMenus: 6, reviewAgain: false })).not.toContain('심사');
  });

  it('초기화한 메뉴가 없으면 메뉴 초기화는 말하지 않는다', () => {
    expect(categoryChangedMessage({ resetMenus: 0, reviewAgain: true })).not.toContain('초기화');
  });
});

describe('isReviewedAgain', () => {
  it('승인된 뒤 업종을 바꿔 승인을 기다리는 샵만 다시 심사받는 중이다', () => {
    expect(isReviewedAgain({ status: 'pending', categoryBefore: 'hair' })).toBe(true);
    expect(isReviewedAgain({ status: 'pending', categoryBefore: null })).toBe(false);
    // 반려됐으면 심사가 끝난 것이라 반려 안내를 보여 준다
    expect(isReviewedAgain({ status: 'rejected', categoryBefore: 'hair' })).toBe(false);
  });
});
