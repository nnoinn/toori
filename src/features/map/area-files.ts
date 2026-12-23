// 경계 자료(areas/의 파일)를 지도에 보일 때만 불러온다 (12/19 회의).
// 한 번 불러온 자료는 계속 쓰고, 불러오지 못하면 경계만 없이 지도를 쓰다가 다음에 다시 시도한다.

import { type AreaFile, type AreaMap, decodeAreas, overlaps } from './area-borders';
import type { MapStage } from './map-config';
import type { MapBounds } from './types';

type AreaSource = {
  load: () => Promise<{ default: AreaFile }>;
  /** 자료가 담은 자리. 있으면 이 자리가 보일 때만 불러온다 */
  bounds?: MapBounds;
};

/**
 * 확대 단계마다 쓰는 자료. 시·군 단계는 전국이 한 화면에 들어올 만큼 멀리서 보므로 점을 더 줄인 파일을 따로 쓴다.
 * 구 단계 파일로 전국을 그리면 느린 폰에서 끌 때마다 1초씩 멈춘다.
 * 새 지역에서 영업을 시작하면 그 시의 동 자료를 만들어 더한다(areas/README.md)
 */
export const AREA_SOURCES: Record<MapStage, readonly AreaSource[]> = {
  city: [{ load: () => import('./areas/city') }],
  gu: [{ load: () => import('./areas/gu') }],
  dong: [
    {
      // 안산시(상록구·단원구)
      load: () => import('./areas/dong-ansan'),
      bounds: { sw: { lat: 37.08, lng: 126.37 }, ne: { lat: 37.38, lng: 126.94 } },
    },
  ],
};

export function createAreaLoader(sourcesByStage: Record<MapStage, readonly AreaSource[]>) {
  const loading = new Map<AreaSource, Promise<AreaMap | null>>();

  function loadOnce(source: AreaSource): Promise<AreaMap | null> {
    const started = loading.get(source);
    if (started) return started;
    const result = source.load().then(
      (file) => decodeAreas(file.default),
      () => {
        loading.delete(source);
        return null;
      },
    );
    loading.set(source, result);
    return result;
  }

  /** 그 단계에서 보이는 영역에 필요한 경계 자료. 불러오지 못한 것은 뺀다 */
  return async (stage: MapStage, view: MapBounds): Promise<AreaMap[]> => {
    const sources = sourcesByStage[stage].filter(({ bounds }) => !bounds || overlaps(bounds, view));
    const maps = await Promise.all(sources.map(loadOnce));
    return maps.filter((map) => map !== null);
  };
}

export const loadAreas = createAreaLoader(AREA_SOURCES);
