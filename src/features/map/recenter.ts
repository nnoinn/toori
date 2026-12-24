// 지도를 가운데(고른 동네·내 위치)로 옮길지 정한다. kakao-map.tsx가 쓴다. 화면 없이 테스트한다.

import type { LatLng } from './types';

/**
 * 가운데가 지난번에 옮긴 곳(last)과 다를 때만 옮긴다. 매물을 보고 지도로 돌아오면 같은 가운데로 한 번 더 불리는데(Activity),
 * 그때 옮기면 손님이 움직여 둔 지도가 처음 자리로 돌아가고 목록도 그 자리 것으로 바뀐다(3-1 점검 23번)
 */
export function shouldRecenter(center: LatLng, last: LatLng | null): boolean {
  return last === null || last.lat !== center.lat || last.lng !== center.lng;
}
