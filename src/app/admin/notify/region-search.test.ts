// 알림 보내기의 지역 찾기(#1075 ⑥, NOTI-19). 기댓값의 근거: 운영자 목록 검색과 같은 규칙(OPS-44)

import { describe, expect, it } from 'vitest';

import { findRegionOptions, type RegionOption } from './region-search';

const option = (name: string, sido: string): RegionOption => ({ code: name, name, sido, count: 1 });

const OPTIONS = [
  option('안산시 단원구', '경기도'),
  option('안산시 상록구', '경기도'),
  option('강남구', '서울특별시'),
  option('부산광역시 중구', '부산광역시'),
];

const names = (query: string) => findRegionOptions(OPTIONS, query).map(({ name }) => name);

describe('findRegionOptions', () => {
  it('이름의 일부로 찾고, 맞는 지역은 처음 순서대로 모두 보여 준다', () => {
    expect(names('안산')).toEqual(['안산시 단원구', '안산시 상록구']);
    expect(names('강남')).toEqual(['강남구']);
  });

  it('띄어쓰기는 보지 않고, 띄어 쓴 낱말은 모두 맞아야 한다', () => {
    expect(names('안산시상록')).toEqual(['안산시 상록구']);
    expect(names(' 상록  안산 ')).toEqual(['안산시 상록구']);
    expect(names('안산 강남')).toEqual([]);
  });

  it('시·도 이름으로도 찾는다', () => {
    expect(names('경기')).toEqual(['안산시 단원구', '안산시 상록구']);
    expect(names('경기 단원')).toEqual(['안산시 단원구']);
    expect(names('부산 중구')).toEqual(['부산광역시 중구']);
  });

  it('아직 적지 않았거나 빈칸만 적었으면 모든 지역을 보여 준다(#1183 리뷰)', () => {
    const all = OPTIONS.map(({ name }) => name);
    expect(names('')).toEqual(all);
    expect(names('  ')).toEqual(all);
  });
});
