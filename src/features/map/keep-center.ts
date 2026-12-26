import type { LatLng } from './types';

/**
 * 지도 칸 크기가 바뀌어도(창 크기 바꾸기, 폰 돌리기, 목록 올리고 내리기) 가운데를 지킨다.
 * 카카오 지도는 칸 크기만 바뀌면 알지 못해서 다시 재라고(relayout) 알려야 한다. 창 크기가 바뀌면 스스로 먼저 다시 재는데,
 * 그때 왼쪽 위를 지켜서 가운데가 밀린다. 그래서 크기가 바뀌기 전의 가운데를 기억해 두었다가 그 자리로 되돌린다(#1012 손-3)
 */
export function keepCenter(map: kakao.maps.Map, box: HTMLElement) {
  const { maps } = window.kakao!;
  const sizeOf = () => `${box.clientWidth}x${box.clientHeight}`;
  let size = sizeOf();
  let center = map.getCenter();
  maps.event.addListener(map, 'idle', () => {
    // 칸 크기가 마지막으로 잰 것과 다르면 카카오 지도가 스스로 다시 재면서 밀어 놓은 가운데다
    if (sizeOf() === size) center = map.getCenter();
  });

  const moveTo = (next: LatLng) => {
    center = new maps.LatLng(next.lat, next.lng);
    map.setCenter(center);
  };
  /** 칸 크기를 다시 재고 가운데를 되돌린다 */
  const refit = () => {
    const kept = center;
    map.relayout();
    map.setCenter(kept);
    center = kept;
    size = sizeOf();
  };
  return { moveTo, refit };
}
