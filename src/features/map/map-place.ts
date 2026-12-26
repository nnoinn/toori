// 지도가 어디를 볼지 정한다. 화면 없이 테스트한다.

import { MAP_FALLBACK_SPAN } from './map-config';
import type { LatLng, MapBounds } from './types';

/**
 * 가운데가 지난번에 옮긴 곳(last)과 다를 때만 옮긴다. 매물을 보고 지도로 돌아오면 같은 가운데로 한 번 더 불리는데(Activity),
 * 그때 옮기면 손님이 움직여 둔 지도가 처음 자리로 돌아가고 목록도 그 자리 것으로 바뀐다(3-1 점검 23번)
 */
export function shouldRecenter(center: LatLng, last: LatLng | null): boolean {
  return last === null || last.lat !== center.lat || last.lng !== center.lng;
}

/**
 * 지도를 열지 못했을 때(광고 차단, 인터넷 끊김) 옆 목록이 보여 줄 범위. 지도를 처음 열면 보이는 만큼을 가운데 둘레로 잡는다.
 * 목록은 지도에 보이는 영역을 기다리므로, 이 범위가 없으면 '불러오는 중'에서 멈춘다(3-1 점검 28번)
 */
export function boundsAround({ lat, lng }: LatLng): MapBounds {
  const { lat: high, lng: wide } = MAP_FALLBACK_SPAN;
  return {
    sw: { lat: lat - high / 2, lng: lng - wide / 2 },
    ne: { lat: lat + high / 2, lng: lng + wide / 2 },
  };
}
