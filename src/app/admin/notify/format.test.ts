// 알림 보내기 화면(A-109) 주소와, 회원 목록에서 고른 사람에게 보낼 때의 문구(A-109 ③)

import { describe, expect, it } from 'vitest';

import { chosenCountText, sentSummaryText, targetNotifyHref } from './format';

describe('알림 보내기 주소', () => {
  it('고객·원장님 한 사람을 정해 열거나, 정하지 않고 연다', () => {
    expect(targetNotifyHref()).toBe('/admin/notify');
    expect(targetNotifyHref({ customer: 'c-1' })).toBe('/admin/notify?customer=c-1');
    expect(targetNotifyHref({ owner: 'o-1' })).toBe('/admin/notify?owner=o-1');
  });
});

describe('보내기 문구', () => {
  it('보낸 뒤 받은 수와 푸시로도 받는 수를 알려 준다', () => {
    expect(sentSummaryText({ count: 1200, pushCount: 3 })).toBe(
      '1,200명에게 보냈어요. 알림함에 들어갔고, 푸시 알림을 켜 둔 3명은 푸시로도 받아요.',
    );
    expect(sentSummaryText({ count: 2, pushCount: 0 })).toBe(
      '2명에게 보냈어요. 알림함에 들어갔고, 푸시 알림을 켜 둔 사람은 없어요.',
    );
  });

  it('고른 사람 중 빠지는 사람이 있으면 몇 명이 왜 빠지는지 알려 준다', () => {
    expect(chosenCountText({ chosen: 12, count: 12, kind: 'ad' })).toBe('고른 12명이 모두 받아요.');
    expect(chosenCountText({ chosen: 12, count: 8, kind: 'ad' })).toBe(
      '고른 12명 중 8명이 받아요. 광고성 정보 수신에 동의하지 않았거나 탈퇴한 4명은 빠져요.',
    );
    expect(chosenCountText({ chosen: 12, count: 11, kind: 'info' })).toBe(
      '고른 12명 중 11명이 받아요. 그사이 탈퇴한 1명은 빠져요.',
    );
  });
});
