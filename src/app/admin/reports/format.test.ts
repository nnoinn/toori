// 운영자 신고 화면(A-111)의 이름표와 주소.

import { describe, expect, it } from 'vitest';

import {
  clearedReportsHref,
  hasReportFilter,
  keptReportValues,
  reasonSummary,
  REPORT_SORT,
  reportsHref,
  reportStatusCounts,
  reportTargetHref,
  reportTargetKind,
  reportTargetLabel,
  toReportParams,
} from './format';

const SHOP = '6f7a8b9c-0d1e-4f2a-8b3c-4d5e6f7a8b9c';
const SLOT = '4d5e6f7a-8b9c-4d0e-8f1a-2b3c4d5e6f7a';
const START = new Date('2026-11-01T13:00:00+09:00');

describe('운영자 신고 화면 이름표', () => {
  it('사유별 건수는 많은 사유부터, 같으면 사유 목록 순서로', () => {
    expect(reasonSummary(['offensive', 'other', 'fake_info', 'other'])).toBe(
      '기타 2, 가짜·과장 정보 1, 불쾌한 내용 1',
    );
    expect(reasonSummary([])).toBe('');
  });

  it('상태 칸은 확인 중부터 상태마다 센 수이고, 0건인 상태는 뺀다', () => {
    expect(reportStatusCounts({ openCount: 4, actionedCount: 0, dismissedCount: 2 })).toEqual([
      { status: 'open', count: 4 },
      { status: 'dismissed', count: 2 },
    ]);
    expect(reportStatusCounts({ openCount: 0, actionedCount: 1, dismissedCount: 0 })).toEqual([
      { status: 'actioned', count: 1 },
    ]);
  });

  it('대상 종류·이름·주소: 매물·시간대가 비면 샵 신고다', () => {
    const base = {
      shopId: SHOP,
      shopName: '샘플 헤어',
      menuName: null,
      slotStartAt: null,
      windowStartAt: null,
    };
    const slot = { ...base, slotId: SLOT, windowId: null, menuName: '커트', slotStartAt: START };
    const window = { ...base, slotId: null, windowId: SLOT, windowStartAt: START };
    const shop = { ...base, slotId: null, windowId: null };
    expect([slot, window, shop].map(reportTargetKind)).toEqual(['slot', 'window', 'shop']);
    expect(reportTargetLabel(slot)).toBe('샘플 헤어 커트 11/1(일) 13:00');
    expect(reportTargetLabel(window)).toBe('샘플 헤어 11/1(일) 13:00 시간대');
    expect(reportTargetLabel(shop)).toBe('샘플 헤어');
    expect(reportTargetHref(shop)).toBe(`/admin/shops/${SHOP}`);
    expect(reportTargetHref(slot)).toContain(SLOT);
    expect(reportTargetHref(window)).toContain(SLOT);
  });
});

describe('신고 목록의 주소와 거르기 (#1075)', () => {
  const read = (href: string) =>
    toReportParams(Object.fromEntries(new URL(href, 'https://x.test').searchParams));
  const chosen = {
    tab: 'all',
    q: '샘플 헤어',
    sort: 'reporters_asc',
    from: '2026-11-01',
    to: '2026-11-30',
    kind: 'window',
    region: '41271',
    page: '2',
  };

  it('기본값(확인 중, 최근 신고부터, 1쪽)과 빈 값은 적지 않는다', () => {
    expect(reportsHref()).toBe('/admin/reports');
    expect(reportsHref({ tab: 'open', query: '', sort: 'latest_desc', page: 1 })).toBe(
      '/admin/reports',
    );
    expect(reportsHref({ tab: 'all', query: 'a b', page: 2 })).toBe(
      '/admin/reports?tab=all&q=a+b&page=2',
    );
    expect(REPORT_SORT.columns).toEqual({ reporters: 'desc', latest: 'desc' });
  });

  it('고른 조건은 주소에 모두 남고, 그 주소를 다시 읽으면 같은 조건이다. 틀린 값은 기본값이다', () => {
    const params = toReportParams(chosen);
    expect(params).toEqual({
      tab: 'all',
      query: '샘플 헤어',
      sort: 'reporters_asc',
      from: '2026-11-01',
      to: '2026-11-30',
      kind: 'window',
      region: '41271',
      page: 2,
    });
    expect(read(reportsHref(params))).toEqual(params);
    for (const kind of ['toString', 'nope', '']) {
      expect(
        toReportParams({ tab: 'x', sort: 'x', from: 'x', to: 'x', kind, region: 'x', page: '1.5' }),
      ).toEqual({
        tab: 'open',
        query: '',
        sort: 'latest_desc',
        from: null,
        to: null,
        kind: null,
        region: null,
        page: 1,
      });
    }
  });

  it('[거르기 지우기]는 거르기 줄의 조건만 지우고, 검색하거나 거르기를 바꿀 때는 탭과 정렬을 같이 보낸다', () => {
    const params = toReportParams(chosen);
    const cleared = { ...params, from: null, to: null, kind: null, region: null, page: 1 };
    expect(read(clearedReportsHref(params))).toEqual(cleared);
    expect(keptReportValues(params)).toEqual({ tab: 'all', sort: 'reporters_asc' });
    expect(keptReportValues(toReportParams({}))).toEqual({});
    expect(hasReportFilter(cleared)).toBe(false);
    for (const name of ['from', 'to', 'kind', 'region'] as const) {
      expect(hasReportFilter(toReportParams({ [name]: chosen[name] })), name).toBe(true);
    }
  });
});
