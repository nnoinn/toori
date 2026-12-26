// 홈 지도에서 핀 대신 보여 주는 구·시·군 단위 묶음 (#204, 시·군은 12/19 회의). 화면 없이 테스트한다.
// 시·군·구마다 매물 수는 서버가 목록과 같은 조건(지도 영역, 필터)으로 센다(slot-list/queries.ts selectMapMarks).
// 여러 시가 보일 만큼 멀리서는 여기서 시·군으로 더한다. 묶음의 자리는 그 지역의 중심(동네 목록)이고, 중심이 보이는 영역 밖이면
// 보이는 매물들의 가운데다.

import { MAP_CITY_GROUP_MIN_LEVEL, MAP_INITIAL_LEVEL, type MapStage, mapStage } from './map-config';
import { findCity, findRegion } from './regions';
import type { LatLng, MapArea, MapBounds } from './types';

export type RegionGroup = {
  /** 시·군·구 코드, 시·군 단계는 시·군 코드(regions.ts City) */
  code: string;
  /** 동네 목록의 짧은 이름(예: 단원구, 안산시). 목록에 없는 구는 null */
  name: string | null;
  /** 묶음의 자리. 이름표를 놓고(labelPosition), 누르면 지도를 여기로 옮긴다 */
  center: LatLng;
  /** 그 지역 안의 매물 수 */
  count: number;
  /** 묶음을 누르면 확대할 레벨 */
  zoomTo: number;
};

/** 그 단계에서 지역 코드가 속하는 지역. 시·군 단계만 구를 시로 바꾸고, 나머지는 그대로다. 묶음·경계·칠이 모두 이 값으로 같은 지역인지 본다 */
export function stageAreaCode(stage: MapStage, code: string): string {
  return stage === 'city' ? (findCity(code)?.code ?? code) : code;
}

/** 지역마다 매물 수를 더한다. 자리는 더한 매물들의 가운데라서 늘 보이는 영역 안이다 */
function sumByCode(
  areas: readonly MapArea[],
  codeOf: (sigunguCode: string) => string,
): Map<string, MapArea> {
  const sums = new Map<string, MapArea>();
  for (const { sigunguCode, slotCount, lat, lng } of areas) {
    const code = codeOf(sigunguCode);
    const before = sums.get(code) ?? { sigunguCode, slotCount: 0, lat, lng };
    const total = before.slotCount + slotCount;
    const middle = (a: number, b: number) => a + ((b - a) * slotCount) / total;
    sums.set(code, {
      sigunguCode: before.sigunguCode,
      slotCount: total,
      lat: middle(before.lat, lat),
      lng: middle(before.lng, lng),
    });
  }
  return sums;
}

/** 같은 시·군·구끼리 더한다(서버가 매물 수에 시간대(#308)를 더할 때) */
export function sumAreas(areas: readonly MapArea[]): MapArea[] {
  return [...sumByCode(areas, (sigunguCode) => sigunguCode).values()];
}

/** 시·군·구마다 센 수를 그 확대 단계의 지역마다 묶어 보이는 영역(bounds) 안에 놓는다. 매물 많은 곳부터 */
export function groupAreas(
  marks: { level: number; items: readonly MapArea[] },
  { sw, ne }: MapBounds,
): RegionGroup[] {
  const stage = mapStage(marks.level);
  const isVisible = ({ lat, lng }: LatLng) =>
    lat >= sw.lat && lat <= ne.lat && lng >= sw.lng && lng <= ne.lng;
  return [...sumByCode(marks.items, (code) => stageAreaCode(stage, code))]
    .map(([code, { sigunguCode, slotCount: count, lat, lng }]): RegionGroup => {
      if (stage === 'dong') {
        // 가까이서도 묶음이 온 것은 핀을 다 찍을 수 없을 만큼 샵이 많아서다. 누르면 핀이 나올 때까지 한 단계씩 확대하므로
        // 늘 보이는 매물들의 가운데에 놓는다
        const name = findRegion(sigunguCode)?.name ?? null;
        return { code, name, center: { lat, lng }, count, zoomTo: Math.max(marks.level - 1, 1) };
      }
      const city = stage === 'city' ? findCity(sigunguCode) : undefined;
      const place = city ?? findRegion(sigunguCode);
      return {
        code,
        name: place?.name ?? null,
        center: place && isVisible(place.center) ? place.center : { lat, lng },
        count,
        // 구가 여럿인 시는 구 단계로, 나머지는 바로 핀이 보이는 단계로
        zoomTo: city && city.regionCount > 1 ? MAP_CITY_GROUP_MIN_LEVEL - 1 : MAP_INITIAL_LEVEL,
      };
    })
    .sort((a, b) => b.count - a.count || a.code.localeCompare(b.code));
}

/** 묶음 이름표의 반쪽 크기(픽셀)에 조금 더한 여백. "단원구 2870"이 112 × 32픽셀이다 */
const LABEL_MARGIN = { width: 64, height: 20 } as const;

/** 묶음 이름표를 놓을 자리. 가장자리에 걸치면 숫자가 잘려 다른 수로 읽히므로 다 보이게 안쪽으로 당긴다 */
export function labelPosition(
  center: LatLng,
  { sw, ne }: MapBounds,
  box: { clientWidth: number; clientHeight: number },
): LatLng {
  const pull = (value: number, from: number, to: number, margin: number, size: number) => {
    // 목록을 크게 올려 지도가 가려져 있으면 크기가 0이다
    const inset = size > 0 ? (to - from) * Math.min(margin / size, 0.5) : 0;
    return Math.min(Math.max(value, from + inset), to - inset);
  };
  return {
    lat: pull(center.lat, sw.lat, ne.lat, LABEL_MARGIN.height, box.clientHeight),
    lng: pull(center.lng, sw.lng, ne.lng, LABEL_MARGIN.width, box.clientWidth),
  };
}
