// 운영자 신고 화면(A-111)의 이름표와 주소.

import { describe, expect, it } from 'vitest';

import {
  reasonSummary,
  reportsHref,
  reportTargetHref,
  reportTargetKind,
  reportTargetLabel,
  toReportTab,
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

  it('목록 주소는 기본값(확인 중, 1쪽)을 빼고, 모르는 탭은 확인 중이다', () => {
    expect(reportsHref()).toBe('/admin/reports');
    expect(reportsHref({ tab: 'open', page: 1 })).toBe('/admin/reports');
    expect(reportsHref({ tab: 'all', page: 2 })).toBe('/admin/reports?tab=all&page=2');
    expect(reportsHref({ tab: 'all', query: 'a b', page: 2 })).toBe(
      '/admin/reports?tab=all&q=a+b&page=2',
    );
    expect(reportsHref({ query: '' })).toBe('/admin/reports');
    expect(toReportTab('all')).toBe('all');
    expect(toReportTab('closed')).toBe('open');
    expect(toReportTab(undefined)).toBe('open');
  });
});
