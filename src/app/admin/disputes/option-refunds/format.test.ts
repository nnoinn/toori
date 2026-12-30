// 옵션 환불 신청 목록의 주소·거르기(#1075)와 넘어온 이유.
// 운영자 확인으로 넘어온 이유(S-111 ③ 4번, #825): 답 기한 전에 넘어왔으면 노쇼 처리, 아니면 24시간 안에 답하지 않음,
// 넘어오지 않고 운영자가 방문 완료 창에서 바로 답했으면 없음.

import { describe, expect, it } from 'vitest';

import {
  clearedOptionRefundsHref,
  escalationReason,
  hasOptionRefundFilter,
  keptOptionRefundValues,
  OPTION_REFUND_SORT,
  optionRefundDetailHref,
  optionRefundsHref,
  toOptionRefundParams,
} from './format';

const DUE = new Date('2026-12-15T12:30:00+09:00');

describe('목록 주소와 거르기 (#1075)', () => {
  const read = (href: string) =>
    toOptionRefundParams(Object.fromEntries(new URL(href, 'https://x.test').searchParams));
  const chosen = {
    q: '샘플 헤어',
    sort: 'shop_desc',
    from: '2026-12-01',
    to: '2026-12-31',
    region: '41271',
    page: '2',
  };

  it('기본값(넘어온 지 오래된 것부터, 1쪽)과 빈 값은 적지 않는다', () => {
    expect(optionRefundsHref()).toBe('/admin/disputes/option-refunds');
    expect(optionRefundsHref({ query: '', sort: 'since_asc', page: 1 })).toBe(
      '/admin/disputes/option-refunds',
    );
    expect(optionRefundsHref({ query: 'a b', page: 2 })).toBe(
      '/admin/disputes/option-refunds?q=a+b&page=2',
    );
    expect(OPTION_REFUND_SORT.columns).toEqual({ since: 'asc', shop: 'asc' });
  });

  it('고른 조건은 주소에 모두 남고, 그 주소를 다시 읽으면 같은 조건이다. 틀린 값은 기본값이다', () => {
    const params = toOptionRefundParams(chosen);
    expect(params).toEqual({
      query: '샘플 헤어',
      sort: 'shop_desc',
      from: '2026-12-01',
      to: '2026-12-31',
      region: '41271',
      page: 2,
    });
    expect(read(optionRefundsHref(params))).toEqual(params);
    expect(
      toOptionRefundParams({ sort: 'x', from: '12/1', to: 'x', region: '99999', page: '-1' }),
    ).toEqual({ query: '', sort: 'since_asc', from: null, to: null, region: null, page: 1 });
  });

  it('[거르기 지우기]는 거르기 줄의 조건만 지우고, 검색하거나 거르기를 바꿀 때는 정렬을 같이 보낸다', () => {
    const params = toOptionRefundParams(chosen);
    const cleared = { ...params, from: null, to: null, region: null, page: 1 };
    expect(read(clearedOptionRefundsHref(params))).toEqual(cleared);
    expect(keptOptionRefundValues(params)).toEqual({ sort: 'shop_desc' });
    expect(keptOptionRefundValues(toOptionRefundParams({}))).toEqual({});
    expect(hasOptionRefundFilter(cleared)).toBe(false);
    for (const name of ['from', 'to', 'region'] as const) {
      expect(hasOptionRefundFilter(toOptionRefundParams({ [name]: chosen[name] })), name).toBe(
        true,
      );
    }
  });
});

describe('escalationReason', () => {
  const open = { answerDueAt: DUE, answeredAt: null };

  it('답 기한 전에 넘어왔으면 노쇼로 처리된 것이다', () => {
    const escalatedAt = new Date(DUE.getTime() - 1);
    expect(escalationReason({ ...open, escalatedAt })).toBe('노쇼로 처리됨');
    // 나중에 운영자가 답해도 이유는 그대로다
    expect(escalationReason({ ...open, escalatedAt, answeredAt: DUE })).toBe('노쇼로 처리됨');
  });

  it('답 기한과 같은 시각부터, 또는 넘기는 작업 전이면 24시간 안에 답하지 않은 것이다', () => {
    expect(escalationReason({ ...open, escalatedAt: DUE })).toBe('24시간 안에 답하지 않음');
    expect(escalationReason({ ...open, escalatedAt: null })).toBe('24시간 안에 답하지 않음');
    // 넘기는 작업 전에 운영자가 답했다
    expect(escalationReason({ answerDueAt: DUE, escalatedAt: DUE, answeredAt: DUE })).toBe(
      '24시간 안에 답하지 않음',
    );
  });

  it('답 기한 전에 운영자가 방문 완료 창에서 바로 답한 신청은 넘어온 이유가 없다', () => {
    const at = new Date(DUE.getTime() - 60_000);
    expect(escalationReason({ answerDueAt: DUE, escalatedAt: at, answeredAt: at })).toBeNull();
  });
});

it('목록에서 예약 상세의 옵션 환불 신청 칸으로 간다', () => {
  expect(optionRefundDetailHref('r-1')).toBe('/admin/reservations/r-1#option-refund');
});
