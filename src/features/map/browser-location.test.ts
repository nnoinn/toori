import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  askBrowserLocation,
  dropBrowserLocation,
  receiveBrowserLocation,
} from './browser-location';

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

/** 위치를 묻는 화면 하나. leave()로 떠나고 comeBack()으로 돌아온다 */
const opened: Array<() => void> = [];
function openScreen() {
  const receive = vi.fn();
  let leave = receiveBrowserLocation(receive);
  opened.push(() => leave());
  return {
    receive,
    leave: () => leave(),
    comeBack: () => {
      leave = receiveBrowserLocation(receive);
    },
  };
}

describe('브라우저에서 내 위치 받기 (C-102)', () => {
  // 브라우저 창 하나가 같이 쓰는 값이라 테스트마다 비운다
  afterEach(() => {
    for (const close of opened.splice(0)) close();
    dropBrowserLocation();
  });

  it('받은 좌표를 준다. 권한을 끈 것과 위치를 못 찾은 것은 다르게 말한다', () => {
    const geolocation = fakeGeolocation();
    const { receive } = openScreen();
    askBrowserLocation(geolocation);
    geolocation.allow(0, CHOJI.lat, CHOJI.lng);
    expect(receive).toHaveBeenLastCalledWith({ ok: true, data: CHOJI });

    askBrowserLocation(geolocation);
    geolocation.refuse(1, 1);
    expect(receive).toHaveBeenLastCalledWith({
      ok: false,
      error: { code: 'LOCATION_DENIED', message: '위치 권한이 꺼져 있어요. 동네를 골라 주세요' },
    });

    askBrowserLocation(geolocation);
    geolocation.refuse(2, 3);
    expect(receive).toHaveBeenLastCalledWith({
      ok: false,
      error: { code: 'LOCATE_FAILED', message: '위치를 가져오지 못했어요. 동네를 골라 주세요' },
    });
    expect(receive).toHaveBeenCalledTimes(3);
  });

  it('기다리는 사이 동네를 골랐으면 늦게 온 위치도, 늦게 온 거절도 버린다 (#1012)', () => {
    const geolocation = fakeGeolocation();
    const { receive } = openScreen();
    askBrowserLocation(geolocation);
    dropBrowserLocation();
    geolocation.allow(0, CHOJI.lat, CHOJI.lng);

    askBrowserLocation(geolocation);
    dropBrowserLocation();
    geolocation.refuse(1, 1);
    expect(receive).not.toHaveBeenCalled();
  });

  it('버린 뒤 다시 물으면 새로 물은 것의 답만 쓴다', () => {
    const geolocation = fakeGeolocation();
    const { receive } = openScreen();
    askBrowserLocation(geolocation);
    dropBrowserLocation();
    askBrowserLocation(geolocation);
    geolocation.allow(0, 0, 0);
    geolocation.allow(1, CHOJI.lat, CHOJI.lng);
    expect(receive).toHaveBeenCalledExactlyOnceWith({ ok: true, data: CHOJI });
  });

  it('기다리다 매물 상세로 갔으면 들고 있다가, 돌아왔을 때 한 번만 준다 (#1012)', () => {
    const geolocation = fakeGeolocation();
    const list = openScreen();
    askBrowserLocation(geolocation);
    list.leave();
    geolocation.allow(0, CHOJI.lat, CHOJI.lng);
    // 상세에는 받을 화면이 없다. 여기서 저장하면 성공이라는 답만 오고 저장되지 않는다
    expect(list.receive).not.toHaveBeenCalled();

    list.comeBack();
    expect(list.receive).toHaveBeenCalledExactlyOnceWith({ ok: true, data: CHOJI });
    list.leave();
    list.comeBack();
    expect(list.receive).toHaveBeenCalledTimes(1);
  });

  it('홈에서 묻고 매물 목록으로 갔으면 지금 보이는 목록이 받는다', () => {
    const geolocation = fakeGeolocation();
    const home = openScreen();
    askBrowserLocation(geolocation);
    home.leave();
    const list = openScreen();
    geolocation.allow(0, CHOJI.lat, CHOJI.lng);
    expect(list.receive).toHaveBeenCalledExactlyOnceWith({ ok: true, data: CHOJI });
    expect(home.receive).not.toHaveBeenCalled();
  });

  it('떠나 있는 사이 온 위치도, 그 뒤에 동네를 골랐으면 버린다', () => {
    const geolocation = fakeGeolocation();
    const list = openScreen();
    askBrowserLocation(geolocation);
    list.leave();
    geolocation.allow(0, CHOJI.lat, CHOJI.lng);
    dropBrowserLocation();
    list.comeBack();
    expect(list.receive).not.toHaveBeenCalled();
  });
});
