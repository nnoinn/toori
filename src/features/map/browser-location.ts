// 브라우저에서 내 위치를 한 번 받는다 (C-102). 화면 없이 테스트한다.
// 위치는 늦게 올 수 있다. 허용할지 묻는 창에 답하지 않으면 끝없이 기다린다.
// 그사이 동네를 골랐으면 늦게 온 위치는 버린다. 쓰면 고른 동네가 저절로 '내 위치'로 바뀐다(#1012)

import { fail, ok, type Result } from '@/lib/result';

import type { LatLng } from './types';

/** 허용한 뒤 브라우저가 위치를 주기를 기다리는 최대 시간 */
const GEOLOCATION_TIMEOUT_MS = 10_000;

/** 위치를 받지 못했거나 저장하지 못했을 때(인터넷 끊김 등) */
export const LOCATE_FAILED_MESSAGE = '위치를 가져오지 못했어요. 동네를 골라 주세요';

/** 마지막 요청의 번호. 홈·목록·지도가 같이 쓴다(한 화면에서 [내 위치로]를 누르고 다른 화면에서 동네를 고를 수 있다) */
let latestRequest = 0;

/** 기다리는 위치를 버린다(동네를 고르기로 했을 때) */
export function dropBrowserLocation(): void {
  latestRequest += 1;
}

/** 내 위치를 묻고, 답이 오면 done을 부른다. 그사이 버렸거나 새로 물었으면 부르지 않는다 */
export function askBrowserLocation(
  geolocation: Pick<Geolocation, 'getCurrentPosition'>,
  done: (result: Result<LatLng>) => void,
): void {
  latestRequest += 1;
  const request = latestRequest;
  const answer = (result: Result<LatLng>) => {
    if (request === latestRequest) done(result);
  };
  geolocation.getCurrentPosition(
    ({ coords }) => answer(ok({ lat: coords.latitude, lng: coords.longitude })),
    (error) =>
      answer(
        error.code === error.PERMISSION_DENIED
          ? fail('LOCATION_DENIED', '위치 권한이 꺼져 있어요. 동네를 골라 주세요')
          : fail('LOCATE_FAILED', LOCATE_FAILED_MESSAGE),
      ),
    { timeout: GEOLOCATION_TIMEOUT_MS, maximumAge: 60_000 },
  );
}
