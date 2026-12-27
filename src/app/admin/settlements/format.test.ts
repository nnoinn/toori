// 운영자 정산 관리 화면의 탭·정렬·주소·지급일 칸 (A-105).

import { describe, expect, it } from 'vitest';

import { SETTLEMENT_STATUSES } from '@/db/schema/settlements';

import {
  bookingAmountCell,
  defaultSettlementSort,
  SETTLEMENT_STATUS_LABELS,
  settlementsHref,
  STATEMENT_STATUS_LABELS,
  statementHref,
  toPayoutDate,
  toSettlementFilter,
  toSettlementSort,
} from './format';

describe('탭과 정렬', () => {
  it('모르는 탭이면 지급 전(기본), 모르는 정렬이면 null(그 탭의 기본 정렬)', () => {
    expect(toSettlementFilter(undefined)).toBe('pending');
    expect(toSettlementFilter('failed')).toBe('failed');
    expect(toSettlementFilter('unknown')).toBe('pending');
    expect(toSettlementSort('amount_high')).toBe('amount_high');
    expect(toSettlementSort('x')).toBeNull();
  });

  it('끝나지 않은 것(지급 전·요청·실패)은 오래된 지급일부터, 지급 완료·전체는 최근 지급일부터', () => {
    expect(defaultSettlementSort('pending')).toBe('payout_old');
    expect(defaultSettlementSort('requested')).toBe('payout_old');
    expect(defaultSettlementSort('failed')).toBe('payout_old');
    expect(defaultSettlementSort('paid')).toBe('payout_new');
    expect(defaultSettlementSort('all')).toBe('payout_new');
  });

  it('정산 상태 4개 모두 이름이 있고, 정산서에는 아직 묶이지 않은 "지급 예정"이 더 있다', () => {
    for (const status of SETTLEMENT_STATUSES) {
      expect(SETTLEMENT_STATUS_LABELS[status], status).toBeTruthy();
      expect(STATEMENT_STATUS_LABELS[status]).toBe(SETTLEMENT_STATUS_LABELS[status]);
    }
    expect(STATEMENT_STATUS_LABELS.scheduled).toBe('지급 예정');
  });
});

describe('목록 주소', () => {
  it('기본값(지급 전, 그 탭의 기본 정렬, 빈 검색어·기간)은 주소에 넣지 않는다', () => {
    expect(settlementsHref({ filter: 'pending' })).toBe('/admin/settlements');
    expect(settlementsHref({ filter: 'pending', sort: 'payout_old' })).toBe('/admin/settlements');
    expect(settlementsHref({ filter: 'paid', sort: 'payout_new' })).toBe(
      '/admin/settlements?status=paid',
    );
  });

  it('탭을 바꿔도 고른 정렬·검색어·기간을 지킨다', () => {
    expect(
      settlementsHref({
        filter: 'failed',
        sort: 'amount_high',
        query: '샘플 헤어',
        from: '2026-11-01',
        to: '2026-11-30',
      }),
    ).toBe(
      '/admin/settlements?status=failed&sort=amount_high&q=%EC%83%98%ED%94%8C+%ED%97%A4%EC%96%B4&from=2026-11-01&to=2026-11-30',
    );
  });

  it('정산 목록과 정산 보류의 쪽을 따로 적는다. 한쪽을 넘겨도 다른 쪽은 그대로다(#1010)', () => {
    expect(settlementsHref({ filter: 'paid', query: 'A', page: 3, holdsPage: 2 })).toBe(
      '/admin/settlements?status=paid&q=A&page=3&holdsPage=2',
    );
    expect(settlementsHref({ filter: 'pending', page: 2 })).toBe('/admin/settlements?page=2');
    expect(settlementsHref({ filter: 'pending', holdsPage: 2 })).toBe(
      '/admin/settlements?holdsPage=2',
    );
    expect(settlementsHref({ filter: 'pending', page: 1, holdsPage: 1 })).toBe(
      '/admin/settlements',
    );
  });

  it('정산서 한 장: 묶인 정산서는 정산 묶음 id로, 지급 예정 정산서는 샵·지급일로 연다', () => {
    expect(
      statementHref({ shopId: 'shop-1', payoutDate: '2026-11-19', settlementId: 'set-1' }),
    ).toBe('/admin/settlements/set-1');
    expect(statementHref({ shopId: 'shop-1', payoutDate: '2026-11-26' })).toBe(
      '/admin/settlements/shops/shop-1/2026-11-26',
    );
    expect(statementHref({ shopId: 'shop-1', payoutDate: '2026-11-26', settlementId: null })).toBe(
      '/admin/settlements/shops/shop-1/2026-11-26',
    );
  });

  it('지급일 칸은 YYYY-MM-DD만 받고, 모양이 틀리면 null(거르지 않는다)', () => {
    expect(toPayoutDate('2026-11-19')).toBe('2026-11-19');
    expect(toPayoutDate('2026-13-01')).toBeNull();
    expect(toPayoutDate('11/19')).toBeNull();
    expect(toPayoutDate(undefined)).toBeNull();
  });

  it('DB에 없는 0년이면 null(그대로 조회하면 오류 화면이 나온다, #1023 61번)', () => {
    expect(toPayoutDate('0000-01-01')).toBeNull();
    expect(toPayoutDate('0001-01-01')).toBe('0001-01-01');
  });
});

describe('bookingAmountCell (S-111 ②)', () => {
  it('옵션이 없으면 판매가 그대로, 풀이 없음', () => {
    expect(
      bookingAmountCell({ salePrice: 23_450, optionsAmount: 0, skippedOptionsAmount: 0 }),
    ).toEqual({ amount: 23_450, detail: null });
  });

  it('고른 옵션을 더하고, 뺀 옵션이 있으면 빼고 풀이에 적는다', () => {
    expect(
      bookingAmountCell({ salePrice: 40_000, optionsAmount: 15_000, skippedOptionsAmount: 0 }),
    ).toEqual({ amount: 55_000, detail: '판매가 40,000원 + 옵션 15,000원' });
    expect(
      bookingAmountCell({ salePrice: 40_000, optionsAmount: 15_000, skippedOptionsAmount: 10_000 }),
    ).toEqual({ amount: 45_000, detail: '판매가 40,000원 + 옵션 15,000원 − 뺀 옵션 10,000원' });
  });
});
