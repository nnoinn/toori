// 운영자 '알림' 메뉴의 탭(#1075 ⑥)과 알림 목록 화면(#373 ⑤)의 주소와 문구.

import { describe, expect, it } from 'vitest';

import {
  ISSUE_REASON_LABELS,
  ISSUE_REASONS,
  labelPushErrors,
  notificationHref,
  notificationResult,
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

  it('알림 상세는 목록 주소 아래에 있다', () => {
    expect(notificationHref('n-1')).toBe('/admin/notifications/n-1');
  });

  it('보낸 결과: 지금 보내거나 기다리는 중이면 보내지 못했다고 하지 않고, 보내지 못한 것만 주황이다', () => {
    const at = '2026-12-31T06:00:00.000Z';
    const result = (status: string, error: string | null, inProgress = false) =>
      notificationResult({ status, error, inProgress });
    expect(result('sent', null)).toEqual({ label: '보냄', badge: 'soft' });
    expect(result('failed', 'expired')).toEqual({ label: '보내지 못함', badge: 'warning' });
    expect(result('no_device', null)).toEqual({ label: '기기 없음', badge: 'muted' });
    expect(result('inbox_only', null)).toEqual({ label: '알림함에만 보냄', badge: 'muted' });
    expect(result('failed', `sending:${at}`, true)).toEqual({ label: '보내는 중', badge: 'muted' });
    expect(result('failed', `queued:${at}`, true)).toEqual({
      label: '차례를 기다리는 중',
      badge: 'muted',
    });
    // 오래돼서 멈춘 것으로 보는 표시는 결과가 '보내지 못함'이다
    expect(result('failed', `sending:${at}`)).toEqual({ label: '보내지 못함', badge: 'warning' });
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
