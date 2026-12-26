// 시·군·구·동 경계선과 연한 칠을 카카오 지도에 그린다 (12/19 회의). 무엇을 그릴지는 area-borders.ts가 고른다.
// 같은 모양의 선은 모두 선 하나에, 칠할 곳은 모두 면 하나에 담는다. 지도에 더해지는 요소가 넷뿐이라 끌거나 확대할 때 가볍다.

import { type AreaLine, areasWithShops, overlaps, visibleLines } from './area-borders';
import { loadAreas } from './area-files';
import { AREA_BORDER, AREA_FILL_OPACITY, mapStage, SHOP_AREA_OUTLINE } from './map-config';
import type { LatLng, MapBounds, MapMarks } from './types';

/** 화면 크기의 이만큼을 사방으로 더 그려 둔다. 조금 끌 때 경계가 뒤늦게 나타나지 않게 */
const VIEW_MARGIN = 0.5;

function drawingArea(map: kakao.maps.Map): MapBounds {
  const bounds = map.getBounds();
  const [sw, ne] = [bounds.getSouthWest(), bounds.getNorthEast()];
  const lat = (ne.getLat() - sw.getLat()) * VIEW_MARGIN;
  const lng = (ne.getLng() - sw.getLng()) * VIEW_MARGIN;
  return {
    sw: { lat: sw.getLat() - lat, lng: sw.getLng() - lng },
    ne: { lat: ne.getLat() + lat, lng: ne.getLng() + lng },
  };
}

export type AreaLayer = {
  /** 지금 보이는 영역·확대 정도·매물이 있는 곳에 맞게 다시 그린다. 그대로면 아무것도 하지 않는다 */
  update: (marks?: MapMarks) => void;
  remove: () => void;
};

export function createAreaLayer(map: kakao.maps.Map): AreaLayer {
  const { maps } = window.kakao!;
  // 색은 테마 색 이름을 읽어 넣는다(핀과 같다)
  const theme = getComputedStyle(document.documentElement);
  const color = (name: string) => theme.getPropertyValue(name).trim();
  const fill = new maps.Polygon({
    map,
    path: [],
    strokeWeight: 0,
    strokeOpacity: 0,
    fillColor: color('--primary'),
    fillOpacity: AREA_FILL_OPACITY,
  });
  const border = new maps.Polyline({
    map,
    path: [],
    strokeColor: color('--muted-foreground'),
    zIndex: 1,
  });
  // 매물이 있는 지역의 둘레: 흰 선 위에 초록 선
  const outlines = [
    new maps.Polyline({
      map,
      path: [],
      strokeColor: color('--card'),
      zIndex: 2,
      ...SHOP_AREA_OUTLINE.under,
    }),
    new maps.Polyline({
      map,
      path: [],
      strokeColor: color('--primary'),
      zIndex: 3,
      ...SHOP_AREA_OUTLINE.line,
    }),
  ];
  const toPath = (points: LatLng[]) => points.map(({ lat, lng }) => new maps.LatLng(lat, lng));
  const toPaths = (lines: AreaLine[]) => lines.map(({ points }) => toPath(points));

  let marks: MapMarks = { kind: 'shops', items: [] };
  /** 가장 최근에 부른 그리기. 자료를 불러오는 사이 지도가 또 바뀌었으면 늦게 끝난 쪽을 버린다 */
  let latest = 0;
  let drawn = '';

  async function draw() {
    const turn = ++latest;
    const zoomStage = mapStage(map.getLevel());
    // 시·군·구마다 센 수로는 매물이 어느 동에 있는지 모른다. 가까이서도 샵이 너무 많거나, 방금 확대해서 핀을 기다리는 동안에는 구 단계로 그린다
    const stage = marks.kind === 'areas' && zoomStage === 'dong' ? 'gu' : zoomStage;
    const shops = marks.items;
    const view = drawingArea(map);
    const areaMaps = await loadAreas(stage, view);
    if (turn !== latest) return;

    const parts = areaMaps.map((areaMap) => {
      const areas = areasWithShops(areaMap, stage, shops);
      // 동은 촘촘해서 둘레를 따로 그리지 않고 얇은 경계선만 둔다
      const lines = visibleLines(areaMap, stage, view, stage === 'dong' ? [] : areas);
      return { ...lines, areas: areas.filter((area) => overlaps(area.bounds, view)) };
    });
    const outline = parts.flatMap((part) => part.outline);
    const borders = parts.flatMap((part) => part.borders);
    const areas = parts.flatMap((part) => part.areas);
    const next = JSON.stringify([
      stage,
      [...outline, ...borders].map(({ bounds }) => bounds),
      areas.map(({ code }) => code),
    ]);
    if (next === drawn) return;
    drawn = next;
    border.setOptions(AREA_BORDER[stage]);
    border.setPath(toPaths(borders));
    for (const line of outlines) line.setPath(toPaths(outline));
    fill.setPath(areas.flatMap(({ rings }) => rings.map(toPath)));
  }

  return {
    update(nextMarks) {
      if (nextMarks) marks = nextMarks;
      void draw();
    },
    remove() {
      latest = -1;
      fill.setMap(null);
      border.setMap(null);
      for (const line of outlines) line.setMap(null);
    },
  };
}
