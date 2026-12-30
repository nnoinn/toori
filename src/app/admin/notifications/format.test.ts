// 운영자 '알림' 메뉴의 탭(#1075 ⑥)과 알림 목록 화면(#373 ⑤)의 주소와 문구.

import { describe, expect, it } from 'vitest';

import {
  ISSUE_REASON_LABELS,
  ISSUE_REASONS,
  labelPushErrors,
  notificationSections,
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

  it('고를 수 있는 이유마다 표의 이유와 같은 말이다', () => {
    const at = '2026-12-25T06:00:00.000Z';
    const errorOf = { stopped: `sending:${at}`, queued: `queued:${at}` } as Record<string, string>;
    expect(ISSUE_REASONS).toHaveLength(8);
    for (const reason of ISSUE_REASONS) {
      const shown = labelPushErrors(errorOf[reason] ?? reason);
      // 보내다 멈춘 것만 표에 "(받았을 수도 있음)"이 더 붙는다. 모르는 값이면 영어 그대로라서 걸린다
      expect(shown.replace('(받았을 수도 있음)', '')).toBe(ISSUE_REASON_LABELS[reason]);
      expect(shown).not.toBe(reason);
    }
  });
});
