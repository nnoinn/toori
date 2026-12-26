import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AreaMap } from './area-borders';
import { loadAreas } from './area-files';
import { createAreaLayer } from './area-layer';
import { AREA_BORDER } from './map-config';
import type { MapMarks } from './types';

// 카카오 지도는 정해 둔 주소에서만 떠서 E2E로 볼 수 없다. 카카오의 선·면만 흉내 내서 무엇을 언제 그리는지 본다.
// 어떤 선과 지역을 고르는지는 area-borders.test.ts가 본다
vi.mock('./area-files', () => ({ loadAreas: vi.fn() }));
const load = vi.mocked(loadAreas);

const border = { setOptions: vi.fn(), setPath: vi.fn(), setMap: vi.fn() };
/** 매물이 있는 지역의 둘레. 흰 선과 초록 선 두 개를 같이 흉내 낸다 */
const outline = { setPath: vi.fn(), setMap: vi.fn() };
const fill = { setPath: vi.fn(), setMap: vi.fn() };

let level: number;
const corner = (lat: number, lng: number) => ({ getLat: () => lat, getLng: () => lng });
const map = {
  getLevel: () => level,
  getBounds: () => ({
    getSouthWest: () => corner(37.2, 126.7),
    getNorthEast: () => corner(37.4, 126.9),
  }),
} as unknown as kakao.maps.Map;

/** 보이는 영역 안에 선 하나만 있는 자료. 선의 위도로 어느 자료를 그렸는지 안다 */
const line = (lat: number) => [
  { lat, lng: 126.75 },
  { lat, lng: 126.85 },
];
const areaMap = (lat: number): AreaMap => ({
  borders: [
    { points: line(lat), bounds: { sw: line(lat)[0], ne: line(lat)[1] }, sides: ['4127152000'] },
  ],
  coasts: [],
  areas: [],
});
/** 구 단계 자료: 단원구 하나 */
const danwon = (lat: number): AreaMap => {
  const bounds = { sw: line(lat)[0], ne: line(lat)[1] };
  return {
    borders: [{ points: line(lat), bounds, sides: ['41273'] }],
    coasts: [],
    areas: [{ code: '41273', rings: [line(lat)], bounds }],
  };
};
const pin = { lat: 37.3, lng: 126.75, slotCount: 1, sigunguCode: '41273' };
const PINS: MapMarks = { kind: 'shops', items: [{ shopId: '1', name: '샵', ...pin }] };
/** 불러온 자료로 그리기가 끝날 때까지 */
const settle = () => new Promise((resolve) => setTimeout(resolve));

beforeEach(() => {
  vi.resetAllMocks();
  level = 6;
  vi.stubGlobal('document', { documentElement: {} });
  vi.stubGlobal('getComputedStyle', () => ({ getPropertyValue: () => 'green' }));
  vi.stubGlobal('window', {
    kakao: {
      maps: {
        Polygon: function Polygon() {
          return fill;
        },
        // 얇은 경계선이 맨 아래(zIndex 1)이고, 둘레의 흰 선과 초록 선이 그 위다
        Polyline: function Polyline({ zIndex }: { zIndex: number }) {
          return zIndex === 1 ? border : outline;
        },
        LatLng: function LatLng(lat: number, lng: number) {
          return { lat, lng };
        },
      },
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('지도에 경계 그리기 (C-201, 12/19 회의)', () => {
  it('자료를 불러오는 사이 확대 단계가 바뀌면, 늦게 끝난 옛 단계의 경계로 덮지 않는다', async () => {
    const dong = Promise.withResolvers<AreaMap[]>();
    const city = Promise.withResolvers<AreaMap[]>();
    load.mockReturnValueOnce(dong.promise).mockReturnValueOnce(city.promise);
    const layer = createAreaLayer(map);
    layer.update();
    level = 9;
    layer.update();
    expect(load.mock.calls.map(([stage]) => stage)).toEqual(['dong', 'city']);

    city.resolve([areaMap(37.3)]);
    await settle();
    dong.resolve([areaMap(37.25)]);
    await settle();
    expect(border.setPath).toHaveBeenCalledExactlyOnceWith([line(37.3)]);
    expect(border.setOptions).toHaveBeenCalledExactlyOnceWith(AREA_BORDER.city);
  });

  it('그릴 것이 그대로면 다시 그리지 않고, 확대 단계가 바뀌면 그 단계의 선으로 다시 그린다', async () => {
    load.mockResolvedValue([areaMap(37.3)]);
    const layer = createAreaLayer(map);
    for (let i = 0; i < 3; i += 1) {
      layer.update();
      await settle();
    }
    expect(border.setPath).toHaveBeenCalledTimes(1);
    expect(fill.setPath).toHaveBeenCalledTimes(1);

    level = 7;
    layer.update();
    await settle();
    expect(border.setPath).toHaveBeenCalledTimes(2);
    expect(border.setOptions).toHaveBeenLastCalledWith(AREA_BORDER.gu);
  });

  it('구 단계에서 매물이 있는 구의 선은 얇은 경계선 대신 또렷한 둘레로 그리고, 동 단계에서는 둘레를 지운다', async () => {
    load.mockResolvedValueOnce([danwon(37.3)]).mockResolvedValueOnce([areaMap(37.25)]);
    const layer = createAreaLayer(map);
    level = 7;
    layer.update(PINS);
    await settle();
    // 흰 선과 초록 선이 같은 자리를 그린다
    expect(outline.setPath.mock.calls).toEqual([[[line(37.3)]], [[line(37.3)]]]);
    expect(border.setPath).toHaveBeenLastCalledWith([]);

    level = 6;
    layer.update();
    await settle();
    expect(outline.setPath).toHaveBeenLastCalledWith([]);
    expect(border.setPath).toHaveBeenLastCalledWith([line(37.25)]);
  });

  it('가까이서 핀 대신 시·군·구마다 센 수를 받으면 어느 동인지 몰라서 구 단계로 그리고, 핀이 오면 동 단계로 돌아온다', async () => {
    load.mockResolvedValueOnce([danwon(37.3)]).mockResolvedValueOnce([areaMap(37.25)]);
    const layer = createAreaLayer(map);
    layer.update({ kind: 'areas', level, items: [pin] });
    await settle();
    expect(border.setOptions).toHaveBeenLastCalledWith(AREA_BORDER.gu);
    expect(outline.setPath).toHaveBeenLastCalledWith([line(37.3)]);
    expect(fill.setPath).toHaveBeenLastCalledWith([line(37.3)]);

    layer.update(PINS);
    await settle();
    expect(load.mock.calls.map(([stage]) => stage)).toEqual(['gu', 'dong']);
    expect(border.setOptions).toHaveBeenLastCalledWith(AREA_BORDER.dong);
  });

  it('지도를 떠나면 경계를 지우고, 그 뒤에 자료가 와도 그리지 않는다', async () => {
    const late = Promise.withResolvers<AreaMap[]>();
    load.mockReturnValueOnce(late.promise);
    const layer = createAreaLayer(map);
    layer.update();
    layer.remove();
    late.resolve([areaMap(37.3)]);
    await settle();
    expect(border.setPath).not.toHaveBeenCalled();
    expect(border.setMap).toHaveBeenCalledExactlyOnceWith(null);
    expect(outline.setMap.mock.calls).toEqual([[null], [null]]);
    expect(fill.setMap).toHaveBeenCalledExactlyOnceWith(null);
  });
});
