import { describe, expect, it } from 'vitest';

import { boundsAround, hasMapMoved, shopSurroundings, shouldRecenter } from './map-place';
import type { MapView } from './types';

const DANWON = { lat: 37.3186, lng: 126.8155 };

describe('지도를 가운데로 옮길지 (3-1 점검 23번)', () => {
  it('처음 열 때와 동네·내 위치가 바뀌었을 때만 옮긴다', () => {
    expect(shouldRecenter(DANWON, null)).toBe(true);
    expect(shouldRecenter({ ...DANWON, lat: 37.3003 }, DANWON)).toBe(true);
    expect(shouldRecenter({ ...DANWON, lng: 126.8468 }, DANWON)).toBe(true);
  });

  it('매물을 보고 돌아왔을 때처럼 가운데가 그대로면 손님이 움직여 둔 자리를 지킨다', () => {
    // 화면이 다시 그려지면 값은 같고 객체만 새것이다
    expect(shouldRecenter({ ...DANWON }, DANWON)).toBe(false);
  });
});

describe('손님이 지도를 움직였는지 (#1012 손-3)', () => {
  // 카카오 지도에서 잰 값(12/26): 폰(390×844)에서 목록을 내려 둔 때와 핀을 눌러 목록이 올라온 뒤
  const listDown: MapView = {
    level: 6,
    bounds: {
      sw: { lat: 37.294483158110715, lng: 126.79771566912837 },
      ne: { lat: 37.34766277118774, lng: 126.83278558994665 },
    },
  };
  const listUp: MapView = {
    level: 6,
    bounds: {
      sw: { lat: 37.30673717908468, lng: 126.79768284786036 },
      ne: { lat: 37.3351925643184, lng: 126.83281323604449 },
    },
  };
  /** 화면 크기의 몇 배만큼 옮긴 지도 */
  const moved = ({ level, bounds: { sw, ne } }: MapView, down: number, right: number): MapView => {
    const lat = (ne.lat - sw.lat) * down;
    const lng = (ne.lng - sw.lng) * right;
    return {
      level,
      bounds: {
        sw: { lat: sw.lat - lat, lng: sw.lng + lng },
        ne: { lat: ne.lat - lat, lng: ne.lng + lng },
      },
    };
  };

  it('목록이 올라오거나 내려가 지도 칸 크기만 바뀌면 움직인 것이 아니다', () => {
    expect(hasMapMoved(listDown, listUp)).toBe(false);
    expect(hasMapMoved(listUp, listDown)).toBe(false);
  });

  it('조금이라도 끌면(화면의 2%) 움직인 것이다', () => {
    expect(hasMapMoved(listUp, moved(listUp, 0.02, 0))).toBe(true);
    expect(hasMapMoved(listUp, moved(listUp, 0, -0.02))).toBe(true);
    expect(hasMapMoved(listDown, moved(listUp, 0.3, 0))).toBe(true);
  });

  it('가운데가 그대로여도 확대·축소하면 움직인 것이다', () => {
    expect(hasMapMoved(listUp, { ...listDown, level: 7 })).toBe(true);
  });
});

describe('고른 샵의 매물을 찾을 범위 (#1012 손-3)', () => {
  it('그 샵을 가운데에 둔 아주 좁은 범위라, 지도 영역이 어떻게 바뀌어도 같다', () => {
    const { sw, ne } = shopSurroundings(DANWON);
    expect((sw.lat + ne.lat) / 2).toBeCloseTo(DANWON.lat, 10);
    expect((sw.lng + ne.lng) / 2).toBeCloseTo(DANWON.lng, 10);
    // 1도는 약 100km라 0.001도면 100m쯤이다
    expect(ne.lat - sw.lat).toBeGreaterThan(0);
    expect(ne.lat - sw.lat).toBeLessThan(0.001);
    expect(ne.lng - sw.lng).toBeGreaterThan(0);
    expect(ne.lng - sw.lng).toBeLessThan(0.001);
  });
});

describe('지도를 열지 못했을 때 목록이 보여 줄 범위 (3-1 점검 28번)', () => {
  it('고른 동네·내 위치가 가운데이고, 남서쪽에서 북동쪽 순서다', () => {
    const { sw, ne } = boundsAround(DANWON);
    expect((sw.lat + ne.lat) / 2).toBeCloseTo(DANWON.lat, 10);
    expect((sw.lng + ne.lng) / 2).toBeCloseTo(DANWON.lng, 10);
    expect(sw.lat).toBeLessThan(ne.lat);
    expect(sw.lng).toBeLessThan(ne.lng);
  });

  it('단원구 가운데에서 열면 걸어갈 만한 초지역은 들어오고 옆 도시(수원역)는 들어오지 않는다', () => {
    const { sw, ne } = boundsAround(DANWON);
    const inside = (lat: number, lng: number) =>
      lat >= sw.lat && lat <= ne.lat && lng >= sw.lng && lng <= ne.lng;
    expect(inside(37.3205, 126.8059)).toBe(true);
    expect(inside(37.2657, 127.0001)).toBe(false);
  });
});
