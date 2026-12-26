import { describe, expect, it } from 'vitest';

import {
  MAP_CITY_GROUP_MIN_LEVEL,
  MAP_INITIAL_LEVEL,
  MAP_REGION_GROUP_MIN_LEVEL,
  mapStage,
} from './map-config';
import { groupAreas, labelPosition, sumAreas } from './region-groups';
import { findCity, findRegion } from './regions';
import type { MapArea, MapBounds } from './types';

const area = (sigunguCode: string, slotCount: number, lat = 37.3, lng = 126.8): MapArea => ({
  sigunguCode,
  slotCount,
  lat,
  lng,
});
/** 안산과 둘레 도시가 모두 보이는 영역 */
const WIDE: MapBounds = { sw: { lat: 37, lng: 126.4 }, ne: { lat: 37.8, lng: 127.3 } };
const guGroups = (...items: MapArea[]) =>
  groupAreas({ level: MAP_REGION_GROUP_MIN_LEVEL, items }, WIDE);
const cityGroups = (...items: MapArea[]) =>
  groupAreas({ level: MAP_CITY_GROUP_MIN_LEVEL, items }, WIDE);

describe('구 단위 묶음 (#204)', () => {
  it('시·군·구마다 매물 수를 보이고, 위치는 그 구의 중심', () => {
    expect(guGroups(area('41273', 5), area('41271', 4))).toMatchObject([
      { code: '41273', name: '단원구', center: findRegion('41273')!.center, count: 5 },
      { code: '41271', name: '상록구', center: findRegion('41271')!.center, count: 4 },
    ]);
  });

  it('묶음 숫자를 모두 더하면 받은 매물 수와 같다(구·시·군 단계, 가까이서 받은 묶음)', () => {
    const items = [area('41273', 3), area('41271', 1), area('41390', 6)];
    for (const level of [MAP_INITIAL_LEVEL, MAP_REGION_GROUP_MIN_LEVEL, MAP_CITY_GROUP_MIN_LEVEL]) {
      const counts = groupAreas({ level, items }, WIDE).map((group) => group.count);
      expect(counts.reduce((sum, count) => sum + count, 0)).toBe(10);
    }
  });

  it('동네 목록에 없는 구는 이름 없이 그 매물들의 가운데에(목록에 없는 코드)', () => {
    expect(guGroups(area('99999', 2, 37.55, 127.1))).toMatchObject([
      { name: null, center: { lat: 37.55, lng: 127.1 }, count: 2 },
    ]);
  });

  it('걸쳐 보이는 지역의 중심이 화면 밖이면, 이름표도 화면 밖에 놓이지 않게 보이는 매물들의 가운데에(#1012 손-3)', () => {
    // 단원구의 서쪽 끝(시화)만 보이는 지도. 단원구와 안산시의 중심은 이보다 동쪽이다
    const west: MapBounds = { sw: { lat: 37.29, lng: 126.7 }, ne: { lat: 37.35, lng: 126.76 } };
    const items = [area('41273', 3, 37.33, 126.74)];
    for (const level of [MAP_REGION_GROUP_MIN_LEVEL, MAP_CITY_GROUP_MIN_LEVEL]) {
      expect(groupAreas({ level, items }, west)[0].center).toEqual({ lat: 37.33, lng: 126.74 });
    }
  });

  it('매물 많은 구부터, 같으면 시·군·구 코드 순', () => {
    const groups = guGroups(area('41390', 1), area('41271', 1), area('41273', 3));
    expect(groups.map((group) => [group.code, group.count])).toEqual([
      ['41273', 3],
      ['41271', 1],
      ['41390', 1],
    ]);
  });
});

describe('시·군 단위 묶음 (12/19 회의)', () => {
  it('같은 시의 구를 하나로 더하고, 구가 없는 시·군은 그대로', () => {
    expect(cityGroups(area('41273', 3), area('41271', 4), area('41390', 1))).toMatchObject([
      { code: '41270', name: '안산시', center: findCity('41271')!.center, count: 7 },
      { code: '41390', name: '시흥시', center: findRegion('41390')!.center, count: 1 },
    ]);
  });

  it('누르면 구가 여럿인 시는 구 단계로, 나머지는 바로 핀 단계로 확대한다', () => {
    const [ansan, siheung] = cityGroups(area('41273', 3), area('41390', 1));
    expect(mapStage(ansan.zoomTo)).toBe('gu');
    expect(ansan.zoomTo).toBe(MAP_CITY_GROUP_MIN_LEVEL - 1);
    expect(siheung.zoomTo).toBe(MAP_INITIAL_LEVEL);
    expect(guGroups(area('41273', 3))[0].zoomTo).toBe(MAP_INITIAL_LEVEL);
  });
});

describe('가까이서 핀을 다 찍을 수 없을 때의 묶음 (#1012 손-3)', () => {
  it('구마다 묶어 보이는 매물들의 가운데에 놓는다. 구의 중심은 화면 밖일 수 있다', () => {
    const near = groupAreas({ level: 5, items: [area('41273', 700, 37.31, 126.81)] }, WIDE);
    expect(near).toMatchObject([
      { code: '41273', name: '단원구', center: { lat: 37.31, lng: 126.81 }, count: 700 },
    ]);
  });

  it('누르면 핀이 나올 때까지 한 단계씩 확대한다', () => {
    const zoomTo = (level: number) =>
      groupAreas({ level, items: [area('41273', 700)] }, WIDE)[0].zoomTo;
    expect([MAP_INITIAL_LEVEL, 5, 2, 1].map(zoomTo)).toEqual([MAP_INITIAL_LEVEL - 1, 4, 1, 1]);
  });
});

describe('묶음 이름표의 자리 (#1012 손-3)', () => {
  // 1픽셀이 위도·경도 0.0001도인 지도
  const bounds = { sw: { lat: 37, lng: 126 }, ne: { lat: 37.06, lng: 126.1 } };
  const place = (lat: number, lng: number) =>
    labelPosition({ lat, lng }, bounds, { clientWidth: 1000, clientHeight: 600 });

  it('지역의 가운데에 놓는다', () => {
    expect(place(37.03, 126.05)).toEqual({ lat: 37.03, lng: 126.05 });
  });

  it('가장자리에 걸치면 숫자가 잘려 다른 수로 읽히므로(52가 5로) 다 보이게 안쪽으로 당긴다', () => {
    const [top, bottom] = [place(37.0599, 126.0999), place(37.0001, 126.0001)];
    for (const { lat, lng } of [top, bottom]) {
      // 이름표는 가로 112픽셀, 세로 32픽셀쯤이다("단원구 2870")
      expect(Math.min(lat - bounds.sw.lat, bounds.ne.lat - lat)).toBeGreaterThan(0.0016);
      expect(Math.min(lng - bounds.sw.lng, bounds.ne.lng - lng)).toBeGreaterThan(0.0056);
    }
    expect(top.lat).toBeGreaterThan(37.055);
    expect(top.lng).toBeGreaterThan(126.09);
  });

  it('폰에서 목록을 크게 올려 지도가 가려진 동안(높이 0) 받은 묶음은 당기지 않는다', () => {
    const center = { lat: 37.0599, lng: 126.05 };
    expect(labelPosition(center, bounds, { clientWidth: 390, clientHeight: 0 })).toEqual(center);
  });
});

describe('시·군·구마다 더하기', () => {
  it('같은 시·군·구를 더하고 자리는 매물들의 가운데로, 없던 시·군·구는 새로 넣는다', () => {
    const window = {
      ...area('41273', 1, 37.34, 126.84),
      shopId: 'a',
      shopName: '시간대만 있는 샵',
    };
    const [danwon, sangnok] = sumAreas([
      area('41273', 3, 37.3, 126.8),
      window,
      area('41271', 1, 37.31, 126.86),
    ]);
    expect(danwon).toEqual({
      sigunguCode: '41273',
      slotCount: 4,
      lat: expect.closeTo(37.31, 9),
      lng: expect.closeTo(126.81, 9),
    });
    expect(sangnok).toEqual(area('41271', 1, 37.31, 126.86));
  });
});
