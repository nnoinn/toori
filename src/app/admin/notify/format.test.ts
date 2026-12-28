// 알림 보내기 화면(A-109) 주소와, 회원 목록에서 고른 사람에게 보낼 때의 문구(A-109 ③)

import { describe, expect, it } from 'vitest';

import {
  chosenCountText,
  recountText,
  sendBlockedText,
  sentSummaryText,
  targetNotifyHref,
} from './format';

describe('알림 보내기 주소', () => {
  it('고객·원장님 한 사람을 정해 열거나, 정하지 않고 연다', () => {
    expect(targetNotifyHref()).toBe('/admin/notify');
    expect(targetNotifyHref({ customer: 'c-1' })).toBe('/admin/notify?customer=c-1');
    expect(targetNotifyHref({ owner: 'o-1' })).toBe('/admin/notify?owner=o-1');
  });
});

describe('보내기 전 확인', () => {
  it('받을 사람이 없거나 광고성을 보낼 수 없는 밤이면 까닭을 보여 주고, 보낼 수 있으면 창을 연다', () => {
    expect(sendBlockedText({ count: 0, quietHours: false })).toBe('조건에 맞는 받을 사람이 없어요');
    expect(sendBlockedText({ count: 3, quietHours: true })).toBe(
      '광고성 알림은 밤 9시~아침 8시에 보낼 수 없어요. 아침 8시 뒤에 보내 주세요',
    );
    // 둘 다면 받을 사람이 없는 것부터 알린다
    expect(sendBlockedText({ count: 0, quietHours: true })).toBe('조건에 맞는 받을 사람이 없어요');
    expect(sendBlockedText({ count: 1, quietHours: false })).toBeNull();
  });

  it('그사이 수가 바뀌면 보내지 않았다는 것과 지금 수를 알려 준다', () => {
    expect(recountText(1200)).toBe(
      '그사이 받을 사람 수가 바뀌어서 아직 보내지 않았어요. 지금은 1,200명이에요.',
    );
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
