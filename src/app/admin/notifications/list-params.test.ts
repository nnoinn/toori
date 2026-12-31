// 운영자 알림 목록의 탭·거르기·정렬 주소. 기댓값의 근거: #1075 ⑥(거르기와 표 제목 정렬, OPS-50과 같은 규칙)

import { describe, expect, it } from 'vitest';

import {
  clearedIssuesHref,
  hasIssueFilter,
  ISSUE_SORT_RULE,
  issueTabHref,
  keptIssueValues,
  notificationIssuesHref,
  toNotificationIssueParams,
} from './list-params';

/** 주소를 다시 읽는다. 화면이 주소를 읽는 것과 같다 */
const read = (href: string) =>
  toNotificationIssueParams(Object.fromEntries(new URL(href, 'https://toori.test').searchParams));

const chosen = {
  tab: 'failed',
  q: '샘플 헤어',
  sort: 'created_asc',
  from: '2026-12-01',
  to: '2026-12-31',
  recipient: 'owner',
  reason: 'expired',
  page: '3',
};

describe('운영자 알림 목록 주소', () => {
  it('고르지 않으면 보내지 못함의 최근 순 1쪽이고, 기본값은 주소에 넣지 않는다', () => {
    expect(toNotificationIssueParams({})).toEqual({
      tab: 'failed',
      sort: 'created_desc',
      query: '',
      from: null,
      to: null,
      recipient: null,
      reason: null,
      page: 1,
    });
    expect(notificationIssuesHref()).toBe('/admin/notifications');
    expect(notificationIssuesHref(toNotificationIssueParams({ tab: 'failed', page: '1' }))).toBe(
      '/admin/notifications',
    );
    expect(notificationIssuesHref({ tab: 'no_device' })).toBe('/admin/notifications?tab=no_device');
    // 표 제목을 처음 누르면 최근 것부터다
    expect(ISSUE_SORT_RULE.columns).toEqual({ created: 'desc' });
  });

  it('고른 값은 모두 주소에 남아서, 다시 읽으면 그대로다', () => {
    const params = toNotificationIssueParams(chosen);
    expect(params).toEqual({
      tab: 'failed',
      sort: 'created_asc',
      query: '샘플 헤어',
      from: '2026-12-01',
      to: '2026-12-31',
      recipient: 'owner',
      reason: 'expired',
      page: 3,
    });
    expect(read(notificationIssuesHref(params))).toEqual(params);
  });

  it('모르는 탭과 정렬은 기본값이고, 모르는 받는 사람·이유와 틀린 날짜는 거르지 않는다', () => {
    const wrong = {
      tab: 'sent',
      sort: 'shop_asc',
      from: '12월',
      to: '2026-13-01',
      recipient: 'toString',
      reason: 'sent',
      page: '-1',
    };
    expect(toNotificationIssueParams(wrong)).toEqual(toNotificationIssueParams({}));
  });

  it("탭을 바꾸면 검색어와 거르기, 정렬이 남고 1쪽부터 본다. '기기 없음'에는 이유가 없어서 이유만 빠진다", () => {
    const params = toNotificationIssueParams(chosen);
    const moved = read(issueTabHref(params, 'no_device'));
    expect(moved).toEqual({ ...params, tab: 'no_device', reason: null, page: 1 });
    expect(issueTabHref(params, 'no_device')).not.toContain('reason');
    // 주소에 직접 적어도 거르지 않는다
    expect(toNotificationIssueParams({ ...chosen, tab: 'no_device' }).reason).toBeNull();
    expect(read(issueTabHref(params, 'failed'))).toEqual({ ...params, page: 1 });
  });

  it('[거르기 지우기]는 거르기만 지우고, 탭과 검색어와 정렬은 남긴다', () => {
    const params = toNotificationIssueParams({ ...chosen, tab: 'no_device' });
    const cleared = read(clearedIssuesHref(params));
    expect(cleared).toEqual({
      ...toNotificationIssueParams({}),
      tab: 'no_device',
      sort: 'created_asc',
      query: '샘플 헤어',
    });
    expect(hasIssueFilter(params)).toBe(true);
    expect(hasIssueFilter(cleared)).toBe(false);
    for (const key of ['from', 'to', 'recipient', 'reason'] as const) {
      expect(hasIssueFilter(toNotificationIssueParams({ [key]: chosen[key] })), key).toBe(true);
    }
  });

  it('검색하거나 거르기를 바꿀 때 탭과 정렬을 그대로 보내고, 기본값은 보내지 않는다', () => {
    expect(keptIssueValues(toNotificationIssueParams({ ...chosen, tab: 'no_device' }))).toEqual({
      tab: 'no_device',
      sort: 'created_asc',
    });
    expect(keptIssueValues(toNotificationIssueParams({ q: '샘플', recipient: 'owner' }))).toEqual(
      {},
    );
  });
});
