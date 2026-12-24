// 홈 지도를 멀리서 볼 때 구·시·군 단위 묶음 (#204, 시·군은 12/19 회의). 화면에서 쓴다. 화면 없이 테스트한다.
// 지도 영역 안 샵의 매물 수를 시·군·구(더 멀리서는 시·군)마다 더한다(목록과 같은 조건: 지도 영역, 필터). 위치는 그 지역의 중심(동네 목록)이다.

import { MAP_CITY_GROUP_MIN_LEVEL, MAP_INITIAL_LEVEL, type MapStage } from './map-config';
import { findCity, findRegion } from './regions';
import type { LatLng, MapShop } from './types';

/** 묶어서 보여주는 단계. 동 단계는 묶지 않고 핀을 보여준다 */
export type GroupStage = Exclude<MapStage, 'dong'>;

export type RegionGroup = {
  /** 구 단계는 시·군·구 코드, 시·군 단계는 시·군 코드(regions.ts City) */
  code: string;
  /** 동네 목록의 짧은 이름(예: 단원구, 안산시). 목록에 없는 구는 null */
  name: string | null;
  /** 묶음을 놓을 자리. 동네 목록의 중심, 목록에 없는 구는 그 구 샵들의 가운데 */
  center: LatLng;
  /** 그 지역 안의 매물 수 */
  count: number;
  /** 묶음을 누르면 확대할 레벨. 구가 여럿인 시는 구 단계로, 나머지는 바로 핀이 보이는 단계로 */
  zoomTo: number;
};

/** 그 단계에서 시·군·구 하나가 속하는 지역 코드. 묶음·경계·칠이 모두 이 값으로 같은 지역인지 본다 */
export function stageAreaCode(stage: GroupStage, sigunguCode: string): string {
  return stage === 'city' ? (findCity(sigunguCode)?.code ?? sigunguCode) : sigunguCode;
}

/** 영역 안 샵을 그 단계의 지역마다 묶는다. 매물 많은 곳부터. 구를 모르는 샵(시·군·구 코드 없음)은 뺀다 */
export function groupShopsByRegion(shops: readonly MapShop[], stage: GroupStage): RegionGroup[] {
  const groups = new Map<
    string,
    { sigunguCode: string; count: number; lat: number; lng: number; shops: number }
  >();
  for (const shop of shops) {
    if (!shop.sigunguCode) continue;
    const code = stageAreaCode(stage, shop.sigunguCode);
    const group = groups.get(code) ?? {
      sigunguCode: shop.sigunguCode,
      count: 0,
      lat: 0,
      lng: 0,
      shops: 0,
    };
    group.count += shop.slotCount;
    group.lat += shop.lat;
    group.lng += shop.lng;
    group.shops += 1;
    groups.set(code, group);
  }
  return [...groups]
    .map(([code, group]) => {
      const city = stage === 'city' ? findCity(group.sigunguCode) : undefined;
      const place = city ?? findRegion(group.sigunguCode);
      return {
        code,
        name: place?.name ?? null,
        center: place?.center ?? { lat: group.lat / group.shops, lng: group.lng / group.shops },
        count: group.count,
        zoomTo: city && city.regionCount > 1 ? MAP_CITY_GROUP_MIN_LEVEL - 1 : MAP_INITIAL_LEVEL,
      };
    })
    .sort((a, b) => b.count - a.count || a.code.localeCompare(b.code));
}
