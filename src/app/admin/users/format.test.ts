// 회원 조회 화면 표시 모양 (A-102, W18). 탭·정렬 읽기와 목록 주소를 본다. 검색어·예약 상태 이름은 ../lookup.test.ts

import { describe, expect, it } from 'vitest';

import {
  clearedUsersHref,
  CUSTOMER_SORT,
  hasUserFilter,
  keptUserValues,
  OWNER_SORT,
  toUserParams,
  toUserSearch,
  toUserTab,
  usersHref,
} from './format';

const NONE = { query: '', from: null, to: null, account: null, shop: null, region: null };

describe('회원 조회 표시 모양', () => {
  it('탭은 owners만 원장님이고 나머지는 고객', () => {
    expect(toUserTab('owners')).toBe('owners');
    expect(toUserTab('customers')).toBe('customers');
    expect(toUserTab(undefined)).toBe('customers');
    expect(toUserTab('admin')).toBe('customers');
  });

  it('정렬은 최근 가입부터가 기본이고, 처음 누르면 이름은 가나다부터, 시각과 수는 최근 것과 많은 것부터다. 기본 정렬은 주소에 넣지 않는다(#1075)', () => {
    const first = (rule: { columns: Record<string, string> }, direction: string) =>
      Object.keys(rule.columns).filter((column) => rule.columns[column] === direction);
    expect(first(CUSTOMER_SORT, 'asc')).toEqual(['name']);
    expect(first(CUSTOMER_SORT, 'desc')).toEqual(['joined', 'reservations', 'cancels', 'noShows']);
    expect(first(OWNER_SORT, 'asc')).toEqual(['name', 'shop']);
    expect(first(OWNER_SORT, 'desc')).toEqual(['slots', 'joined']);

    expect(toUserParams({}).sort).toBe('joined_desc');
    expect(toUserParams({ sort: 'name_asc' }).sort).toBe('name_asc');
    // 예전 주소의 정렬, 그 탭에 없는 열은 기본 정렬로 본다
    expect(toUserParams({ sort: 'latest' }).sort).toBe('joined_desc');
    expect(toUserParams({ sort: 'shop_asc' }).sort).toBe('joined_desc');
    expect(toUserParams({ tab: 'owners', sort: 'shop_asc' }).sort).toBe('shop_asc');
    expect(usersHref({ tab: 'owners', sort: 'joined_desc' })).toBe('/admin/users?tab=owners');
    expect(usersHref({ tab: 'customers', sort: 'joined_asc' })).toBe(
      '/admin/users?tab=customers&sort=joined_asc',
    );
  });

  it('주소 값 읽기: 고른 조건을 모두 읽고, 모양이 틀린 값은 거르지 않는다. 입점 상태와 지역은 원장님만 읽는다(#1075)', () => {
    const raw = {
      q: ' 샘플 ',
      from: '2026-10-31',
      to: '2026-10-01',
      account: 'withdrawn',
      shop: 'rejected',
      region: '41271',
    };
    const common = { query: '샘플', from: '2026-10-01', to: '2026-10-31', account: 'withdrawn' };
    expect(toUserParams({ ...raw, tab: 'owners', sort: 'slots_asc', page: '3' })).toEqual({
      tab: 'owners',
      ...common,
      shop: 'rejected',
      region: '41271',
      sort: 'slots_asc',
      page: 3,
    });
    expect(toUserSearch('customers', raw)).toEqual({ ...common, shop: null, region: null });
    expect(toUserParams({})).toEqual({ tab: 'customers', ...NONE, sort: 'joined_desc', page: 1 });
    const wrong = { from: '10월', to: '2026-13-01', account: 'all', shop: 'open', region: '1' };
    expect(toUserParams({ ...wrong, tab: 'owners', page: '0' })).toEqual({
      tab: 'owners',
      ...NONE,
      sort: 'joined_desc',
      page: 1,
    });
  });

  it('고른 조건은 주소에 모두 남고, 그 주소를 다시 읽으면 같은 조건이다. 1쪽과 숫자가 아닌 쪽은 넣지 않는다', () => {
    const params = toUserParams({
      tab: 'owners',
      q: 'kim',
      sort: 'name_asc',
      from: '2026-10-01',
      to: '2026-10-31',
      account: 'active',
      shop: 'pending',
      region: '41273',
      page: '3',
    });
    const href = usersHref(params);
    expect(href).toBe(
      '/admin/users?tab=owners&q=kim&sort=name_asc&from=2026-10-01&to=2026-10-31&account=active&shop=pending&region=41273&page=3',
    );
    expect(toUserParams(Object.fromEntries(new URL(href, 'https://t.test').searchParams))).toEqual(
      params,
    );
    expect(usersHref({ tab: 'customers', page: 1 })).toBe('/admin/users?tab=customers');
    expect(usersHref({ tab: 'customers', page: Number('abc') })).toBe('/admin/users?tab=customers');
  });

  it('[거르기 지우기]는 거르기만 지우고 탭·검색어·정렬은 남긴다. 검색할 때는 탭과 정렬을 같이 보낸다', () => {
    const params = toUserParams({ tab: 'owners', q: 'kim', sort: 'name_asc', shop: 'pending' });
    expect(clearedUsersHref({ ...params, page: 2 })).toBe(
      '/admin/users?tab=owners&q=kim&sort=name_asc',
    );
    expect(keptUserValues(params)).toEqual({ tab: 'owners', sort: 'name_asc' });
    expect(keptUserValues(toUserParams({}))).toEqual({ tab: 'customers' });
  });

  it('거르기를 하나라도 고르면 고른 조건이 있다고 본다. 검색어만 있으면 아니다', () => {
    const search = toUserSearch('owners', { q: 'kim' });
    expect(hasUserFilter(search)).toBe(false);
    for (const patch of [
      { from: '2026-10-01' },
      { to: '2026-10-01' },
      { account: 'active' },
      { shop: 'pending' },
      { region: '41273' },
    ]) {
      expect(hasUserFilter(toUserSearch('owners', patch))).toBe(true);
    }
  });
});
