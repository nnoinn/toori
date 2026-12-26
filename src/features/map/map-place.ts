// 지도가 어디를 볼지 정한다. 화면 없이 테스트한다.

import { MAP_FALLBACK_SPAN } from './map-config';
import type { LatLng, MapBounds, MapView } from './types';

/**
 * 가운데가 지난번에 옮긴 곳(last)과 다를 때만 옮긴다. 매물을 보고 지도로 돌아오면 같은 가운데로 한 번 더 불리는데(Activity),
 * 그때 옮기면 손님이 움직여 둔 지도가 처음 자리로 돌아가고 목록도 그 자리 것으로 바뀐다(3-1 점검 23번)
 */
export function shouldRecenter(center: LatLng, last: LatLng | null): boolean {
  return last === null || last.lat !== center.lat || last.lng !== center.lng;
}

/**
 * 손님이 지도를 옮기거나 확대·축소했는지. 핀으로 고른 샵은 이때 풀려 다시 전체 매물을 보여 준다(#19 D27).
 * 지도 칸 크기만 바뀌면 아니다. 폰에서 목록을 내려 둔 채 핀을 누르면 목록이 올라오며 지도가 줄어드는데, 이것까지 움직인 것으로 보면
 * 고른 샵의 매물이 나오자마자 전체로 바뀐다(#1012 손-3)
 */
export function hasMapMoved(before: MapView, after: MapView): boolean {
  if (before.level !== after.level) return true;
  return (['lat', 'lng'] as const).some((axis) => {
    const [a, b] = [before.bounds, after.bounds];
    const size = Math.max(a.ne[axis] - a.sw[axis], b.ne[axis] - b.sw[axis]);
    const shift = Math.abs(a.sw[axis] + a.ne[axis] - b.sw[axis] - b.ne[axis]) / 2;
    // 크기를 다시 재면 가운데가 1~2픽셀 어긋난다. 화면의 1%까지는 그대로로 본다
    return shift > size * 0.01;
  });
}

const boundsOf = ({ lat, lng }: LatLng, span: LatLng): MapBounds => ({
  sw: { lat: lat - span.lat / 2, lng: lng - span.lng / 2 },
  ne: { lat: lat + span.lat / 2, lng: lng + span.lng / 2 },
});

/**
 * 핀으로 고른 샵의 매물을 찾을 범위. 지도 영역으로 찾으면 지도가 줄어 그 핀이 영역 밖으로 나갔을 때 매물이 있는데도 못 찾는다.
 * 샵 하나의 매물만 찾으므로 그 자리 둘레 10m쯤이면 된다
 */
export function shopSurroundings(shop: LatLng): MapBounds {
  return boundsOf(shop, { lat: 0.0002, lng: 0.0002 });
}

/**
 * 지도를 열지 못했을 때(광고 차단, 인터넷 끊김) 옆 목록이 보여 줄 범위. 지도를 처음 열면 보이는 만큼을 가운데 둘레로 잡는다.
 * 목록은 지도에 보이는 영역을 기다리므로, 이 범위가 없으면 '불러오는 중'에서 멈춘다(3-1 점검 28번)
 */
export function boundsAround(center: LatLng): MapBounds {
  return boundsOf(center, MAP_FALLBACK_SPAN);
}
