// 지도에 그릴 시·군·구·동 경계와 칠할 곳 고르기 (12/19 회의). 화면 없이 테스트한다.
// 자료는 areas/(scripts/build-map-areas.mjs가 만든다), 불러오기는 area-files.ts, 지도에 그리는 일은 area-layer.ts가 한다.

import type { MapStage } from './map-config';
import { stageAreaCode } from './region-groups';
import type { LatLng, MapBounds, MapShop } from './types';

/** areas/ 자료 파일의 모양. 이웃한 두 지역이 맞닿은 선은 한 번만 들어 있다(점선이 겹쳐 실선처럼 보이지 않게) */
export type AreaFile = {
  /** 좌표 1도를 몇 칸으로 나눴는지 */
  scale: number;
  /** 앞에서부터 이만큼이 다른 지역과 맞닿은 선이다. 나머지는 바닷가라서 칠할 때와 매물이 있는 지역의 둘레에만 쓴다 */
  borderCount: number;
  /** 선. 앞 점과의 차이만 글자로 적은 구글 폴리라인 방식 */
  lines: string[];
  /** 지역 코드 → 둘레마다 이어 붙일 선 번호. 거꾸로 잇는 선은 ~번호(음수) */
  areas: Record<string, number[][]>;
};

export type AreaLine = {
  points: LatLng[];
  bounds: MapBounds;
  /** 이 선에 닿은 지역 코드. 자료 안의 두 지역 사이면 2개, 자료에 없는 지역과 맞닿으면 1개 */
  sides: string[];
};

export type Area = {
  code: string;
  /** 둘레. 섬이나 구멍이 있으면 여러 개다 */
  rings: LatLng[][];
  bounds: MapBounds;
};

export type AreaMap = {
  /** 이웃한 지역과 맞닿은 선 */
  borders: AreaLine[];
  /** 바닷가 */
  coasts: AreaLine[];
  areas: Area[];
};

/** 폴리라인 글자 → 좌표. 한 글자에 다섯 비트씩, 위도·경도 순서로 앞 점과의 차이가 들어 있다 */
export function decodeLine(text: string, scale: number): LatLng[] {
  const points: LatLng[] = [];
  let at = 0;
  let lat = 0;
  let lng = 0;
  const nextDelta = () => {
    let value = 0;
    let shift = 0;
    let chunk: number;
    do {
      chunk = text.charCodeAt(at++) - 63;
      value |= (chunk & 31) << shift;
      shift += 5;
    } while (chunk >= 32);
    return value & 1 ? ~(value >> 1) : value >> 1;
  };
  while (at < text.length) {
    lat += nextDelta();
    lng += nextDelta();
    points.push({ lat: lat / scale, lng: lng / scale });
  }
  return points;
}

function boundsOf(points: readonly LatLng[]): MapBounds {
  const sw = { lat: Infinity, lng: Infinity };
  const ne = { lat: -Infinity, lng: -Infinity };
  for (const { lat, lng } of points) {
    sw.lat = Math.min(sw.lat, lat);
    sw.lng = Math.min(sw.lng, lng);
    ne.lat = Math.max(ne.lat, lat);
    ne.lng = Math.max(ne.lng, lng);
  }
  return { sw, ne };
}

export function decodeAreas(file: AreaFile): AreaMap {
  const lines = file.lines.map((text): AreaLine => {
    const points = decodeLine(text, file.scale);
    return { points, bounds: boundsOf(points), sides: [] };
  });
  const areas = Object.entries(file.areas).map(([code, ringLines]): Area => {
    const rings = ringLines.map((indexes) =>
      indexes.flatMap((index, i) => {
        const line = lines[index < 0 ? ~index : index];
        line.sides.push(code);
        const points = index < 0 ? line.points.toReversed() : line.points;
        // 이어 붙일 때 다음 선의 첫 점은 앞 선의 끝 점과 같다
        return i === 0 ? points : points.slice(1);
      }),
    );
    return { code, rings, bounds: boundsOf(rings.flat()) };
  });
  return {
    borders: lines.slice(0, file.borderCount),
    coasts: lines.slice(file.borderCount),
    areas,
  };
}

/** 두 영역이 조금이라도 겹치는지 */
export function overlaps(a: MapBounds, b: MapBounds): boolean {
  return (
    a.sw.lat <= b.ne.lat && a.ne.lat >= b.sw.lat && a.sw.lng <= b.ne.lng && a.ne.lng >= b.sw.lng
  );
}

/** 자료의 지역(구 또는 동)이 그 단계에서 속하는 지역. 시·군 단계에서는 구를 시로 바꾼다 */
const areaCodeAt = (stage: MapStage, code: string) =>
  stage === 'dong' ? code : stageAreaCode(stage, code);

/** 그 단계에서 한 지역의 안쪽 선인지. 예: 시·군 단계에서 같은 시 안의 구 경계 */
const isInner = ({ sides: [one, other] }: AreaLine, stage: MapStage) =>
  other !== undefined && areaCodeAt(stage, one) === areaCodeAt(stage, other);

/**
 * 그릴 선: 보이는 영역에 걸친 선만.
 * - outline: 매물이 있는 지역(shopAreas)의 둘레. 물가에서 끊기지 않게 바닷가도 넣는다. 그 단계의 안쪽 선은 뺀다
 * - borders: 나머지 지역끼리의 경계선. 바닷가는 지도에 이미 보여서 그리지 않는다
 */
export function visibleLines(
  map: AreaMap,
  stage: MapStage,
  view: MapBounds,
  shopAreas: readonly Area[] = [],
): { outline: AreaLine[]; borders: AreaLine[] } {
  const codes = new Set(shopAreas.map(({ code }) => code));
  const isDrawn = (line: AreaLine) => !isInner(line, stage) && overlaps(line.bounds, view);
  const isOutline = ({ sides }: AreaLine) => sides.some((code) => codes.has(code));
  return {
    outline: [...map.borders, ...map.coasts].filter((line) => isOutline(line) && isDrawn(line)),
    borders: map.borders.filter((line) => !isOutline(line) && isDrawn(line)),
  };
}

/** 연하게 칠할 지역: 매물이 있는 곳. 동 단계는 샵이 들어 있는 동, 그보다 멀리서는 시·군·구 코드로 찾는다 */
export function areasWithShops(map: AreaMap, stage: MapStage, shops: readonly MapShop[]): Area[] {
  const codes = new Set(
    shops.map((shop) =>
      stage === 'dong'
        ? areaAt(map, shop)
        : shop.sigunguCode && areaCodeAt(stage, shop.sigunguCode),
    ),
  );
  return map.areas.filter((area) => codes.has(areaCodeAt(stage, area.code)));
}

/** 좌표가 들어 있는 지역 코드. 없으면 undefined */
export function areaAt(map: AreaMap, point: LatLng): string | undefined {
  const here = { sw: point, ne: point };
  return map.areas.find((area) => overlaps(area.bounds, here) && isInside(area.rings, point))?.code;
}

/** 점에서 동쪽으로 그은 선이 둘레를 홀수 번 지나면 안이다(구멍 안은 짝수 번이라 바깥) */
function isInside(rings: LatLng[][], { lat, lng }: LatLng): boolean {
  let inside = false;
  for (const ring of rings) {
    for (let i = 1; i < ring.length; i++) {
      const [a, b] = [ring[i - 1], ring[i]];
      if (a.lat > lat === b.lat > lat) continue;
      if (lng < a.lng + ((lat - a.lat) / (b.lat - a.lat)) * (b.lng - a.lng)) inside = !inside;
    }
  }
  return inside;
}
