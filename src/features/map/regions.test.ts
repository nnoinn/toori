import { describe, expect, it } from 'vitest';

import {
  FEATURED_REGIONS,
  findCity,
  findRegion,
  REGION_SIDOS,
  REGIONS,
  regionFullName,
} from './regions';

describe('전국 동네 목록 (#200)', () => {
  it('시·군·구 코드는 다섯 자리이고 겹치지 않는다', () => {
    const codes = REGIONS.map((region) => region.code);
    expect(codes.every((code) => /^\d{5}$/.test(code))).toBe(true);
    expect(new Set(codes).size).toBe(codes.length);
  });

  it('안산시 상록구·단원구는 예전과 코드·이름이 같다(이미 고른 동네 쿠키·관심 동네가 그대로 맞게)', () => {
    expect(findRegion('41271')).toMatchObject({ name: '상록구', sigungu: '안산시 상록구' });
    expect(findRegion('41273')).toMatchObject({ name: '단원구', sigungu: '안산시 단원구' });
    // 예전 중심 좌표와 같다(소수 6자리)
    expect(findRegion('41271')?.center.lat).toBeCloseTo(37.3009718344204, 5);
    expect(findRegion('41273')?.center.lng).toBeCloseTo(126.815325520507, 5);
  });

  it('지금 영업하는 동네(안산 두 곳)를 맨 위에 둔다', () => {
    expect(FEATURED_REGIONS.map((region) => region.code)).toEqual(['41271', '41273']);
  });

  it('시·도마다 그 시·도 코드로 시작하는 시·군·구가 있다', () => {
    for (const sido of REGION_SIDOS) {
      expect(sido.regions.length).toBeGreaterThan(0);
      expect(sido.regions.every((region) => region.code.startsWith(sido.code))).toBe(true);
      expect(sido.regions.every((region) => region.sido === sido.name)).toBe(true);
    }
  });

  it('일반구가 있는 시는 시 대신 구를 고른다(샵의 시·군·구 코드가 구 코드라서)', () => {
    expect(findRegion('41270')).toBeUndefined(); // 안산시
    expect(findRegion('11680')?.sigungu).toBe('강남구');
  });

  it('세종은 시·도 하나를 동네로 쓴다', () => {
    expect(findRegion('36110')?.sigungu).toBe('세종특별자치시');
  });

  it('중심 좌표는 모두 우리나라 안이다', () => {
    for (const { center } of REGIONS) {
      expect(center.lat).toBeGreaterThan(33);
      expect(center.lat).toBeLessThan(39);
      expect(center.lng).toBeGreaterThan(124);
      expect(center.lng).toBeLessThan(132);
    }
  });

  it('없는 코드는 undefined', () => {
    expect(findRegion('99999')).toBeUndefined();
  });
});

describe('문장에 쓰는 동네 이름', () => {
  it('이름이 하나뿐이면 시·군·구 이름 그대로', () => {
    expect(regionFullName(findRegion('41273')!)).toBe('안산시 단원구');
    expect(regionFullName(findRegion('11680')!)).toBe('강남구');
  });

  it('다른 시·도에도 같은 이름이 있으면 시·도를 앞에 붙인다', () => {
    expect(regionFullName(findRegion('11140')!)).toBe('서울특별시 중구');
    expect(regionFullName(findRegion('26110')!)).toBe('부산광역시 중구');
  });

  it('붙인 뒤에는 전국에서 이름이 겹치지 않는다', () => {
    const names = REGIONS.map(regionFullName);
    expect(new Set(names).size).toBe(names.length);
  });
});

describe('시·군으로 묶기 (12/19 회의)', () => {
  it('일반구는 앞의 시, 자치구는 특별시·광역시로 묶는다', () => {
    expect(findCity('41271')).toMatchObject({ code: '41270', name: '안산시', regionCount: 2 });
    expect(findCity('41273')).toBe(findCity('41271'));
    expect(findCity('11680')).toMatchObject({ code: '11000', name: '서울시', regionCount: 25 });
    expect(findCity('26110')).toMatchObject({ code: '26000', name: '부산시' });
    // 2026년 7월 전남과 통합한 옛 광주광역시의 구 5곳
    expect(findCity('12210')).toMatchObject({ code: '12000', name: '광주시', regionCount: 5 });
  });

  it('구가 없는 시·군과 세종은 그대로 하나다(광역시 안의 군도)', () => {
    expect(findCity('41390')).toMatchObject({ code: '41390', name: '시흥시', regionCount: 1 });
    expect(findCity('26710')).toMatchObject({ code: '26710', name: '기장군', regionCount: 1 });
    expect(findCity('36110')).toMatchObject({ code: '36110', name: '세종시', regionCount: 1 });
  });

  it('코드 앞 네 자리가 같은 다른 군을 섞지 않는다', () => {
    expect(findCity('43740')?.name).toBe('영동군');
    expect(findCity('43745')?.name).toBe('증평군');
  });

  it('이름표 자리는 안의 구 중심들의 가운데', () => {
    const [sangnok, danwon] = [findRegion('41271')!, findRegion('41273')!];
    const ansan = findCity('41271')!;
    expect(ansan.center.lat).toBeCloseTo((sangnok.center.lat + danwon.center.lat) / 2, 8);
    expect(ansan.center.lng).toBeCloseTo((sangnok.center.lng + danwon.center.lng) / 2, 8);
  });

  it('모든 시·군·구가 시·군에 들어가고, 시·군 이름은 구로 끝나지 않는다', () => {
    for (const region of REGIONS) expect(findCity(region.code)?.name).toMatch(/[시군]$/);
    expect(findCity('99999')).toBeUndefined();
  });
});
