// '이의제기·신고·문의' 탭과 홈 카드(#1075 ④)의 주소와 글.

import { describe, expect, it } from 'vitest';

import { REVIEW_BADGE, SLOT_STATUS_BADGES } from '../reservations/format';
import {
  CASE_KINDS,
  caseCountText,
  caseListHref,
  caseNote,
  caseStatusBadge,
  type CaseSummaries,
  totalCases,
} from './format';

const OLDEST = new Date('2026-12-24T10:05:00+09:00');

describe('caseListHref', () => {
  it('합치기 전 주소를 그대로 쓰고, 검색어는 어느 탭으로 가도 남긴다', () => {
    expect(CASE_KINDS.map((kind) => caseListHref(kind))).toEqual([
      '/admin/disputes',
      '/admin/disputes/option-refunds',
      '/admin/reports',
      '/admin/inquiries',
    ]);
    expect(CASE_KINDS.map((kind) => caseListHref(kind, 'a b'))).toEqual([
      '/admin/disputes?q=a+b',
      '/admin/disputes/option-refunds?q=a+b',
      '/admin/reports?q=a+b',
      '/admin/inquiries?q=a+b',
    ]);
  });
});

describe('caseStatusBadge', () => {
  it('매물·예약과 같은 뜻이면 같은 색이다: 처리할 것은 확인 필요, 끝난 것은 마감과 같다', () => {
    expect(caseStatusBadge(true)).toBe(REVIEW_BADGE);
    expect(caseStatusBadge(false)).toBe(SLOT_STATUS_BADGES.closed);
  });
});

describe('홈 카드', () => {
  it('신고는 대상 수라서 곳으로, 나머지는 건으로 센다', () => {
    expect(caseCountText('reports', { count: 2, reports: 5 })).toBe('2곳');
    expect(caseCountText('disputes', { count: 1234, oldestAt: OLDEST })).toBe('1,234건');
  });

  it('가장 오래 기다린 것의 시각을, 신고는 들어온 신고 수를 적는다. 처리할 것이 없으면 적지 않는다', () => {
    expect(caseNote({ count: 1, oldestAt: OLDEST })).toBe('가장 오래된 접수 2026-12-24 10:05');
    expect(caseNote({ count: 2, reports: 5 })).toBe('들어온 신고 5건');
    expect(caseNote({ count: 0, oldestAt: null })).toBeNull();
    expect(caseNote({ count: 0, reports: 0 })).toBeNull();
  });

  it('네 가지를 모두 더한다', () => {
    const summaries: CaseSummaries = {
      disputes: { count: 1, oldestAt: OLDEST },
      'option-refunds': { count: 20, oldestAt: OLDEST },
      reports: { count: 300, reports: 999 },
      inquiries: { count: 4000, oldestAt: OLDEST },
    };
    expect(totalCases(summaries)).toBe(4321);
  });
});
