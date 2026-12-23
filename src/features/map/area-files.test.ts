import { describe, expect, it, vi } from 'vitest';

import { type AreaFile, decodeAreas } from './area-borders';
import { AREA_SOURCES, createAreaLoader } from './area-files';
import { REGIONS } from './regions';
import type { MapBounds } from './types';

const EMPTY: AreaFile = { scale: 1, borderCount: 0, lines: [], areas: {} };
const box = (swLat: number, swLng: number, neLat: number, neLng: number): MapBounds => ({
  sw: { lat: swLat, lng: swLng },
  ne: { lat: neLat, lng: neLng },
});

describe('경계 자료 불러오기', () => {
  const ANSAN = box(37.1, 126.4, 37.4, 126.9);
  const setup = () => {
    const file = () => vi.fn(async () => ({ default: EMPTY }));
    const [city, gu, dong] = [file(), file(), file()];
    const load = createAreaLoader({
      city: [{ load: city }],
      gu: [{ load: gu }],
      dong: [{ load: dong, bounds: ANSAN }],
    });
    return { load, city, gu, dong };
  };

  it('그 단계의 자료만, 한 번만 불러온다', async () => {
    const { load, city, gu, dong } = setup();
    expect(await load('gu', ANSAN)).toHaveLength(1);
    expect(await load('gu', ANSAN)).toHaveLength(1);
    expect(gu).toHaveBeenCalledTimes(1);
    expect(city).not.toHaveBeenCalled();
    expect(dong).not.toHaveBeenCalled();
  });

  it('동 자료는 그 시가 보일 때만 불러온다', async () => {
    const { load, dong } = setup();
    expect(await load('dong', box(37.5, 127, 37.6, 127.1))).toEqual([]);
    expect(dong).not.toHaveBeenCalled();
    expect(await load('dong', box(37.3, 126.8, 37.35, 126.85))).toHaveLength(1);
    expect(dong).toHaveBeenCalledTimes(1);
  });

  it('불러오지 못하면 경계 없이 넘어가고(지도와 핀은 그대로), 다음에 다시 시도한다', async () => {
    const { load, gu } = setup();
    gu.mockRejectedValueOnce(new Error('인터넷 끊김'));
    expect(await load('gu', ANSAN)).toEqual([]);
    expect(await load('gu', ANSAN)).toHaveLength(1);
    expect(gu).toHaveBeenCalledTimes(2);
  });
});

describe('경계 자료 파일', () => {
  it.each(['city', 'gu'] as const)(
    '%s 단계 자료의 지역은 동네 목록(regions.ts)의 시·군·구와 똑같다',
    async (stage) => {
      const [{ load }] = AREA_SOURCES[stage];
      const codes = Object.keys((await load()).default.areas);
      expect(codes.toSorted()).toEqual(REGIONS.map((region) => region.code).toSorted());
    },
  );

  it('동 자료를 불러올 자리는 그 자료의 지역을 모두 담는다', async () => {
    for (const { load, bounds } of AREA_SOURCES.dong) {
      const { areas } = decodeAreas((await load()).default);
      expect(areas.length).toBeGreaterThan(0);
      for (const area of areas) {
        expect(area.bounds.sw.lat).toBeGreaterThanOrEqual(bounds!.sw.lat);
        expect(area.bounds.sw.lng).toBeGreaterThanOrEqual(bounds!.sw.lng);
        expect(area.bounds.ne.lat).toBeLessThanOrEqual(bounds!.ne.lat);
        expect(area.bounds.ne.lng).toBeLessThanOrEqual(bounds!.ne.lng);
      }
    }
  });
});
