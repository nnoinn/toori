// 운영자 목록의 주소 만들기 (#1075).

import { describe, expect, it } from 'vitest';

import { pageValue, toListHref, valuesInHref } from './list-href';

describe('목록 주소', () => {
  it('값이 있는 것만 준 순서대로 적고, 하나도 없으면 물음표도 없다', () => {
    expect(toListHref('/admin/x', { q: '', from: null, to: undefined })).toBe('/admin/x');
    expect(toListHref('/admin/x', { status: 'all', q: '', sort: 'a_asc' })).toBe(
      '/admin/x?status=all&sort=a_asc',
    );
    expect(toListHref('/admin/x', { q: '가 & 나' })).toBe('/admin/x?q=%EA%B0%80+%26+%EB%82%98');
  });

  it('1쪽은 적지 않는다', () => {
    expect([undefined, 1, 2, 12].map(pageValue)).toEqual([null, null, '2', '12']);
  });

  it('주소에 적힌 값을 이름마다 돌려준다. 적힌 값이 없으면 비어 있다', () => {
    expect(valuesInHref('/admin/x')).toEqual({});
    expect(valuesInHref(toListHref('/admin/x', { status: 'all', q: '가 & 나' }))).toEqual({
      status: 'all',
      q: '가 & 나',
    });
  });
});
