// 운영자 이의제기 목록의 탭·거르기·정렬과 주소 (A-104, #1075).

import { describe, expect, it } from 'vitest';

import {
  clearedDisputesHref,
  DISPUTE_FILTERS,
  disputeSortRule,
  disputesHref,
  disputeTabHref,
  hasDisputeFilter,
  keptDisputeValues,
  toDisputeParams,
} from './list-params';

/** 주소를 다시 읽은 값 */
const read = (href: string) =>
  toDisputeParams(Object.fromEntries(new URL(href, 'https://x.test').searchParams));

const chosen = {
  status: 'resolved',
  q: '샘플 헤어',
  sort: 'shop_desc',
  from: '2026-11-01',
  to: '2026-11-30',
  type: 'refund_exception',
  region: '41271',
  page: '3',
};

describe('탭과 정렬', () => {
  it('모르는 탭이면 확인 중(기본), 모르는 정렬이면 그 탭의 처음 정렬', () => {
    expect(toDisputeParams({}).filter).toBe('open');
    expect(toDisputeParams({ status: 'nope' }).filter).toBe('open');
    expect(toDisputeParams({ status: 'all' }).filter).toBe('all');
    // 예전 주소의 정렬 값
    expect(toDisputeParams({ sort: 'received_new' }).sort).toBe('received_asc');
    expect(toDisputeParams({ status: 'resolved', sort: 'x' }).sort).toBe('handled_desc');
    expect(toDisputeParams({ status: 'all', sort: 'received_asc' }).sort).toBe('received_asc');
  });

  it('처음 정렬: 확인 중은 오래 기다린 것부터, 결론은 최근에 결론 낸 것부터, 전체는 최근에 받은 것부터. 샵은 가나다부터', () => {
    const rules = DISPUTE_FILTERS.map((filter) => {
      const { columns, initial } = disputeSortRule(filter);
      expect(columns).toMatchObject({ shop: 'asc', handled: 'desc' });
      return `${filter} ${initial.column} ${initial.direction}, 받은 시각 ${columns.received}`;
    });
    expect(rules).toEqual([
      'open received asc, 받은 시각 asc',
      'resolved handled desc, 받은 시각 desc',
      'all received desc, 받은 시각 desc',
    ]);
  });

  it('결론 시각 정렬은 결론 탭에서만 쓴다. 다른 탭에서는 그 탭의 처음 정렬이다', () => {
    expect(toDisputeParams({ status: 'resolved', sort: 'handled_asc' }).sort).toBe('handled_asc');
    expect(toDisputeParams({ sort: 'handled_asc' }).sort).toBe('received_asc');
    expect(toDisputeParams({ status: 'all', sort: 'handled_asc' }).sort).toBe('received_desc');
  });
});

describe('목록 주소', () => {
  it('기본값(확인 중, 그 탭의 처음 정렬, 1쪽, 빈 검색어·거르기)은 주소에 넣지 않는다', () => {
    expect(disputesHref()).toBe('/admin/disputes');
    expect(disputesHref({ filter: 'open', query: '', sort: 'received_asc', page: 1 })).toBe(
      '/admin/disputes',
    );
    expect(disputesHref({ filter: 'resolved', query: 'T1234', sort: 'handled_desc' })).toBe(
      '/admin/disputes?status=resolved&q=T1234',
    );
    expect(disputesHref({ filter: 'open', sort: 'received_desc', page: 2 })).toBe(
      '/admin/disputes?sort=received_desc&page=2',
    );
  });

  it('고른 조건은 주소에 모두 남고, 그 주소를 다시 읽으면 같은 조건이다', () => {
    const params = toDisputeParams(chosen);
    expect(params).toEqual({
      filter: 'resolved',
      sort: 'shop_desc',
      query: '샘플 헤어',
      from: '2026-11-01',
      to: '2026-11-30',
      type: 'refund_exception',
      region: '41271',
      page: 3,
    });
    expect(read(disputesHref(params))).toEqual(params);
  });

  it('모양이 틀린 날짜, 모르는 종류·지역은 거르지 않고, 틀린 쪽은 1쪽이다', () => {
    for (const type of ['toString', 'nope', '']) {
      expect(
        toDisputeParams({ from: '11/1', to: 'x', type, region: '99999', page: '0' }),
      ).toMatchObject({ from: null, to: null, type: null, region: null, page: 1 });
    }
  });

  it('탭을 바꾸면 검색어와 거르기는 남고 1쪽부터 본다. 정렬은 고른 것만 남고, 고르지 않았으면 그 탭의 처음 정렬이다', () => {
    const params = toDisputeParams(chosen);
    expect(read(disputeTabHref(params, 'all'))).toEqual({ ...params, filter: 'all', page: 1 });
    const first = toDisputeParams({ ...chosen, status: 'open', sort: undefined });
    expect(read(disputeTabHref(first, 'all'))).toEqual({
      ...first,
      filter: 'all',
      sort: 'received_desc',
      page: 1,
    });
    // 결론 시각으로 보다가 결론 시각이 없는 탭으로 가면 그 탭의 처음 정렬이다
    const handled = toDisputeParams({ status: 'resolved', sort: 'handled_asc' });
    expect(disputeTabHref(handled, 'open')).toBe('/admin/disputes');
  });

  it('[거르기 지우기]는 거르기 줄의 조건만 지우고, 검색하거나 거르기를 바꿀 때는 탭과 정렬을 같이 보낸다', () => {
    const params = toDisputeParams(chosen);
    expect(read(clearedDisputesHref(params))).toEqual({
      ...params,
      from: null,
      to: null,
      type: null,
      region: null,
      page: 1,
    });
    expect(keptDisputeValues(params)).toEqual({ status: 'resolved', sort: 'shop_desc' });
    expect(keptDisputeValues(toDisputeParams({}))).toEqual({});
  });

  it('거르기 조건이 하나라도 있으면 거른 목록이다. 탭·검색어·정렬은 세지 않는다', () => {
    expect(hasDisputeFilter(toDisputeParams({ status: 'all', q: 'a', sort: 'shop_asc' }))).toBe(
      false,
    );
    for (const name of ['from', 'to', 'type', 'region'] as const) {
      expect(hasDisputeFilter(toDisputeParams({ [name]: chosen[name] })), name).toBe(true);
    }
  });
});
