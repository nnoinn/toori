// 입점 승인 목록(A-101)의 탭·거르기·정렬 주소. 기댓값의 근거: #360 1번(탭마다 처음 순서), #1075(거르기와 표 제목 정렬, OPS-50과 같은 규칙)

import { describe, expect, it } from 'vitest';

import { sortValue } from '../list-sort';
import {
  clearedShopsHref,
  hasReviewFilter,
  keptReviewValues,
  REVIEW_FILTERS,
  reviewSortRule,
  shopsHref,
  shopTabHref,
  toReviewParams,
  toReviewSort,
} from './list-params';

/** 주소를 다시 읽는다. 화면이 주소를 읽는 것과 같다 */
const read = (href: string) =>
  toReviewParams(Object.fromEntries(new URL(href, 'https://toori.test').searchParams));

const chosen = {
  status: 'approved',
  sort: 'shop_desc',
  q: '샘플 헤어',
  from: '2026-11-01',
  to: '2026-11-30',
  category: 'nail_lash',
  region: '41271',
  page: '3',
};

describe('입점 승인 목록 정렬', () => {
  it('처음에 승인 대기는 먼저 신청한 것부터, 전체는 최근 신청부터, 반려·승인·AI 자동 승인은 최근에 심사한 것부터다', () => {
    const initial = REVIEW_FILTERS.map((filter) => [
      filter,
      sortValue(reviewSortRule(filter).initial),
    ]);
    expect(Object.fromEntries(initial)).toEqual({
      pending: 'applied_asc',
      rejected: 'reviewed_desc',
      approved: 'reviewed_desc',
      ai_auto: 'reviewed_desc',
      all: 'applied_desc',
    });
  });

  it('표 제목을 처음 누르면 시각은 최근부터(승인 대기의 신청 시각은 먼저 신청한 것부터), 샵은 가나다순이다', () => {
    expect(reviewSortRule('all').columns).toEqual({
      applied: 'desc',
      shop: 'asc',
      reviewed: 'desc',
    });
    expect(reviewSortRule('pending').columns.applied).toBe('asc');
  });

  it('승인 대기에서는 심사 시각으로 정렬하지 않는다. 모르는 값도 그 탭의 처음 정렬이다', () => {
    expect(sortValue(toReviewSort('reviewed_asc', 'pending'))).toBe('applied_asc');
    // 다른 표 제목은 승인 대기에서도 고른 그대로다
    expect(sortValue(toReviewSort('shop_asc', 'pending'))).toBe('shop_asc');
    expect(sortValue(toReviewSort('applied_desc', 'pending'))).toBe('applied_desc');
    expect(sortValue(toReviewSort('reviewed_asc', 'all'))).toBe('reviewed_asc');
    // 표 제목으로 바꾸기 전의 주소 값
    expect(sortValue(toReviewSort('applied_new', 'pending'))).toBe('applied_asc');
    expect(sortValue(toReviewSort(undefined, 'approved'))).toBe('reviewed_desc');
  });
});

describe('입점 승인 목록 주소', () => {
  it('고르지 않으면 승인 대기의 처음 정렬 1쪽이고, 기본값은 주소에 넣지 않는다', () => {
    expect(toReviewParams({})).toEqual({
      filter: 'pending',
      sort: 'applied_asc',
      query: '',
      from: null,
      to: null,
      category: null,
      region: null,
      page: 1,
    });
    expect(shopsHref()).toBe('/admin/shops');
    expect(shopsHref(toReviewParams({ status: 'nope', page: '1' }))).toBe('/admin/shops');
    expect(shopsHref(toReviewParams({ status: 'approved', sort: 'reviewed_desc' }))).toBe(
      '/admin/shops?status=approved',
    );
  });

  it('고른 값은 모두 주소에 남아서, 다시 읽으면 그대로다', () => {
    const params = toReviewParams(chosen);
    expect(params).toEqual({
      filter: 'approved',
      sort: 'shop_desc',
      query: '샘플 헤어',
      from: '2026-11-01',
      to: '2026-11-30',
      category: 'nail_lash',
      region: '41271',
      page: 3,
    });
    expect(read(shopsHref(params))).toEqual(params);
  });

  it('모양이 틀린 날짜, 모르는 업종·지역은 거르지 않고, 틀린 쪽은 1쪽이다', () => {
    for (const category of ['toString', 'nope', '']) {
      expect(
        toReviewParams({ from: '11/1', to: 'x', category, region: '99999', page: '0' }),
      ).toMatchObject({ from: null, to: null, category: null, region: null, page: 1 });
    }
  });

  it('탭을 바꾸면 검색어와 거르기는 남고 1쪽부터 본다. 정렬은 고른 것만 남고, 고르지 않았으면 그 탭의 처음 정렬이다', () => {
    const params = toReviewParams(chosen);
    expect(read(shopTabHref(params, 'all'))).toEqual({ ...params, filter: 'all', page: 1 });
    const first = toReviewParams({ ...chosen, status: 'pending', sort: undefined });
    expect(read(shopTabHref(first, 'approved'))).toEqual({
      ...first,
      filter: 'approved',
      sort: 'reviewed_desc',
      page: 1,
    });
    // 심사 시각으로 보다가 승인 대기로 가면 그 탭의 처음 정렬이다
    const reviewed = toReviewParams({ status: 'approved', sort: 'reviewed_asc' });
    expect(shopTabHref(reviewed, 'pending')).toBe('/admin/shops');
  });

  it('[거르기 지우기]는 거르기 줄의 조건만 지우고, 검색하거나 거르기를 바꿀 때는 탭과 정렬을 같이 보낸다', () => {
    const params = toReviewParams(chosen);
    expect(read(clearedShopsHref(params))).toEqual({
      ...params,
      from: null,
      to: null,
      category: null,
      region: null,
      page: 1,
    });
    expect(keptReviewValues(params)).toEqual({ status: 'approved', sort: 'shop_desc' });
    expect(keptReviewValues(toReviewParams({}))).toEqual({});
  });

  it('거르기 조건이 하나라도 있으면 거른 목록이다. 탭·검색어·정렬은 세지 않는다', () => {
    expect(hasReviewFilter(toReviewParams({ status: 'all', q: 'a', sort: 'shop_asc' }))).toBe(
      false,
    );
    for (const name of ['from', 'to', 'category', 'region'] as const) {
      expect(hasReviewFilter(toReviewParams({ [name]: chosen[name] })), name).toBe(true);
    }
  });
});
