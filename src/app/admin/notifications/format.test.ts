// 운영자 '알림' 메뉴의 탭(#1075 ⑥)과 알림 목록 화면(#373 ⑤)의 주소와 문구.

import { describe, expect, it } from 'vitest';

import {
  labelPushErrors,
  notificationIssuesHref,
  notificationSections,
  toNotificationIssueTab,
} from './format';

describe('알림 주소와 문구', () => {
  it('보내기와 목록 탭은 합치기 전 주소를 그대로 쓰고, 목록에만 보내지 못한 알림 수를 적는다', () => {
    expect(notificationSections(3)).toEqual([
      { key: 'send', href: '/admin/notify', label: '보내기' },
      { key: 'list', href: '/admin/notifications', label: '목록', count: 3 },
    ]);
    // 아직 읽는 중이면 null을 넘겨서 자리만 비워 둔다
    expect(notificationSections(null)[1].count).toBeNull();
  });

  it('모르는 종류는 보내지 못함이고, 첫 쪽이면 주소에 쪽을 넣지 않는다', () => {
    expect(toNotificationIssueTab('no_device')).toBe('no_device');
    expect(toNotificationIssueTab('sent')).toBe('failed');
    expect(toNotificationIssueTab(undefined)).toBe('failed');
    expect(notificationIssuesHref({ tab: 'failed' })).toBe('/admin/notifications?tab=failed');
    expect(notificationIssuesHref({ tab: 'no_device', page: 1 })).toBe(
      '/admin/notifications?tab=no_device',
    );
    expect(notificationIssuesHref({ tab: 'no_device', page: 3 })).toBe(
      '/admin/notifications?tab=no_device&page=3',
    );
  });

  it('기기마다 결과를 읽기 쉬운 말로 바꾸고 모르는 값은 그대로 둔다', () => {
    expect(labelPushErrors('expired,failed')).toBe('구독 끝남, 보내기 실패');
    expect(labelPushErrors('timeout')).toBe('timeout');
    expect(labelPushErrors('sending:2026-12-25T06:00:00.000Z')).toBe(
      '보내다 멈춤(받았을 수도 있음)',
    );
    expect(labelPushErrors('queued:2026-12-25T06:00:00.000Z')).toBe(
      '차례를 기다리다 아직 보내지 못함',
    );
    expect(labelPushErrors('quiet_hours')).toBe('밤 9시가 지나 광고성 푸시를 보내지 않음');
    expect(labelPushErrors('too_late')).toBe('차례를 기다리다 때가 지나 보내지 않음');
    expect(labelPushErrors('no_device')).toBe('보내기 전에 푸시를 끔');
    expect(labelPushErrors('error')).toBe('보내다 오류');
    expect(labelPushErrors(null)).toBe('-');
  });
});
