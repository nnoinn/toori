// 브라우저에서 내 위치를 한 번 받는다 (C-102). 화면 없이 테스트한다.
// 위치는 늦게 올 수 있다. 허용할지 묻는 창에 답하지 않으면 끝없이 기다리고, 그사이 손님은 다른 일을 할 수 있다(#1012).
// - 동네를 골랐으면 늦게 온 위치는 버린다. 쓰면 고른 동네가 저절로 '내 위치'로 바뀐다
// - 다른 화면으로 갔으면 지금 보이는 화면이 받는다(홈에서 누르고 목록으로 감). 위치를 묻는 화면(홈·목록·지도)은 한 번에 하나만 보인다
// - 매물 상세처럼 받을 화면이 없으면 들고 있다가 돌아왔을 때 준다. 상세에서 저장하면 성공이라는 답만 오고 저장되지 않는다
//   (Next.js는 지금 화면에 없는 서버 함수를 부르면 그 함수가 저장하는 쿠키를 뺀다)

import { fail, ok, type Result } from '@/lib/result';

import type { LatLng } from './types';

/** 허용한 뒤 브라우저가 위치를 주기를 기다리는 최대 시간 */
const GEOLOCATION_TIMEOUT_MS = 10_000;

/** 위치를 받지 못했거나 저장하지 못했을 때(인터넷 끊김 등) */
export const LOCATE_FAILED_MESSAGE = '위치를 가져오지 못했어요. 동네를 골라 주세요';

type Receive = (result: Result<LatLng>) => void;

/** 마지막 요청의 번호. 앞 요청의 답은 버린다 */
let latestRequest = 0;
/** 지금 보이는 화면이 위치를 받는 함수 */
let receiver: Receive | null = null;
/** 받을 화면이 없을 때 온 답 */
let held: Result<LatLng> | null = null;

/** 화면이 보이는 동안 위치를 받는다. 떠나 있는 사이 온 답이 있으면 바로 준다. 화면을 떠날 때 돌려준 함수를 부른다 */
export function receiveBrowserLocation(receive: Receive): () => void {
  receiver = receive;
  const waiting = held;
  held = null;
  if (waiting) receive(waiting);
  return () => {
    if (receiver === receive) receiver = null;
  };
}

/** 기다리던 위치를 버린다(동네를 고르기로 했을 때) */
export function dropBrowserLocation(): void {
  latestRequest += 1;
  held = null;
}

/** 내 위치를 묻는다. 답은 receiveBrowserLocation으로 받는다 */
export function askBrowserLocation(geolocation: Pick<Geolocation, 'getCurrentPosition'>): void {
  dropBrowserLocation();
  const request = latestRequest;
  const answer = (result: Result<LatLng>) => {
    if (request !== latestRequest) return;
    if (receiver) receiver(result);
    else held = result;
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
