import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { keepCenter } from './keep-center';

// 카카오 지도는 정해 둔 주소에서만 떠서 E2E로 볼 수 없다. 진짜 지도에서 잰 대로(12/26) 흉내 낸다:
// 칸 크기를 다시 재면(relayout) 왼쪽 위를 지켜서 가운데가 밀리고, 가운데가 바뀌면 그 자리에서 바로 'idle'을 보낸다.
// 셈이 쉽게 위도·경도를 화면 픽셀로 센다
class LatLng {
  constructor(
    readonly lat: number,
    readonly lng: number,
  ) {}
}

const box = { clientWidth: 0, clientHeight: 0 };
let map: kakao.maps.Map;

/** 창 크기가 바뀐다. 카카오 지도는 이때만 스스로 다시 잰다 */
function resizeWindow(width: number, height: number) {
  Object.assign(box, { clientWidth: width, clientHeight: height });
  map.relayout();
}

beforeEach(() => {
  Object.assign(box, { clientWidth: 1000, clientHeight: 800 });
  let measured = { ...box };
  let center = new LatLng(500, 500);
  const idle: (() => void)[] = [];
  const moveTo = (next: LatLng) => {
    center = next;
    idle.forEach((handler) => handler());
  };
  map = {
    getCenter: () => center,
    setCenter: moveTo,
    relayout() {
      const lat = center.lat + (box.clientHeight - measured.clientHeight) / 2;
      const lng = center.lng + (box.clientWidth - measured.clientWidth) / 2;
      measured = { ...box };
      moveTo(new LatLng(lat, lng));
    },
  } as unknown as kakao.maps.Map;
  vi.stubGlobal('window', {
    kakao: {
      maps: {
        LatLng,
        event: { addListener: (_: unknown, __: string, handler: () => void) => idle.push(handler) },
      },
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('지도 칸 크기가 바뀌어도 가운데 지키기 (#1012 손-3)', () => {
  const start = () => keepCenter(map, box as HTMLElement);

  it('창 크기가 바뀌면 카카오 지도가 먼저 다시 재며 가운데를 밀어 놓는데, 바뀌기 전의 가운데로 되돌린다', () => {
    const keeper = start();
    resizeWindow(700, 600);
    expect(map.getCenter()).toEqual({ lat: 400, lng: 350 });
    keeper.refit();
    expect(map.getCenter()).toEqual({ lat: 500, lng: 500 });
  });

  it('칸 크기만 바뀌어도(폰에서 목록이 올라옴) 가운데를 지킨다. 움직이는 동안 여러 번 다시 재도 밀리지 않는다', () => {
    const keeper = start();
    for (const height of [777, 641, 512, 400]) {
      box.clientHeight = height;
      keeper.refit();
      expect(map.getCenter()).toEqual({ lat: 500, lng: 500 });
    }
  });

  it('손님이 지도를 옮겼으면 옮긴 자리를 지킨다', () => {
    const keeper = start();
    resizeWindow(700, 600);
    keeper.refit();
    map.setCenter(new LatLng(120, 80) as unknown as kakao.maps.LatLng);
    resizeWindow(1000, 800);
    keeper.refit();
    expect(map.getCenter()).toEqual({ lat: 120, lng: 80 });
  });

  it('폰에서 목록을 크게 올려 지도가 가려진 동안 동네가 바뀌면, 다시 보일 때 새 동네가 가운데다', () => {
    const keeper = start();
    box.clientHeight = 0;
    keeper.moveTo({ lat: 900, lng: 900 });
    box.clientHeight = 400;
    keeper.refit();
    expect(map.getCenter()).toEqual({ lat: 900, lng: 900 });
  });
});
