import { describe, expect, it, vi } from 'vitest';

import { askBrowserLocation, dropBrowserLocation } from './browser-location';

type Answer = { ok: PositionCallback; fail: PositionErrorCallback };

/** 답을 손으로 주는 가짜 브라우저 위치. 허용할지 묻는 창에 답하지 않은 동안을 흉내 낸다 */
function fakeGeolocation() {
  const asked: Answer[] = [];
  return {
    getCurrentPosition: (ok: PositionCallback, fail?: PositionErrorCallback | null) => {
      asked.push({ ok, fail: fail! });
    },
    allow: (index: number, lat: number, lng: number) =>
      asked[index].ok({ coords: { latitude: lat, longitude: lng } } as GeolocationPosition),
    refuse: (index: number, code: number) =>
      asked[index].fail({ code, PERMISSION_DENIED: 1 } as GeolocationPositionError),
  };
}

const CHOJI = { lat: 37.3205, lng: 126.8059 };

describe('브라우저에서 내 위치 받기 (C-102)', () => {
  it('받은 좌표를 준다. 권한을 끈 것과 위치를 못 찾은 것은 다르게 말한다', () => {
    const geolocation = fakeGeolocation();
    const done = vi.fn();
    askBrowserLocation(geolocation, done);
    geolocation.allow(0, CHOJI.lat, CHOJI.lng);
    expect(done).toHaveBeenLastCalledWith({ ok: true, data: CHOJI });

    askBrowserLocation(geolocation, done);
    geolocation.refuse(1, 1);
    expect(done).toHaveBeenLastCalledWith({
      ok: false,
      error: { code: 'LOCATION_DENIED', message: '위치 권한이 꺼져 있어요. 동네를 골라 주세요' },
    });

    askBrowserLocation(geolocation, done);
    geolocation.refuse(2, 3);
    expect(done).toHaveBeenLastCalledWith({
      ok: false,
      error: { code: 'LOCATE_FAILED', message: '위치를 가져오지 못했어요. 동네를 골라 주세요' },
    });
    expect(done).toHaveBeenCalledTimes(3);
  });

  it('기다리는 사이 동네를 골랐으면 늦게 온 위치도, 늦게 온 거절도 버린다 (#1012)', () => {
    const geolocation = fakeGeolocation();
    const done = vi.fn();
    askBrowserLocation(geolocation, done);
    dropBrowserLocation();
    geolocation.allow(0, CHOJI.lat, CHOJI.lng);

    askBrowserLocation(geolocation, done);
    dropBrowserLocation();
    geolocation.refuse(1, 1);
    expect(done).not.toHaveBeenCalled();
  });

  it('버린 뒤 다시 물으면 새로 물은 것의 답만 쓴다', () => {
    const geolocation = fakeGeolocation();
    const first = vi.fn();
    const second = vi.fn();
    askBrowserLocation(geolocation, first);
    dropBrowserLocation();
    askBrowserLocation(geolocation, second);
    geolocation.allow(0, 0, 0);
    geolocation.allow(1, CHOJI.lat, CHOJI.lng);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledExactlyOnceWith({ ok: true, data: CHOJI });
  });
});
