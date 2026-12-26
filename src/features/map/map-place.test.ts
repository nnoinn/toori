import { describe, expect, it } from 'vitest';

import { boundsAround, shouldRecenter } from './map-place';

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
