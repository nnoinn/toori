'use client';

// 서버 시각으로 가는 시계(손 점검 30번). 화면을 열어 둔 사이 시간이 지나면 바뀌어야 하는 것(C-308 환불 불가, HOLD-15 시작 20분 전)에 쓴다.
// 기준 숫자는 정책 파일(@/server/policy)의 함수로만 보고, 예약할 수 있는지는 누를 때 서버가 다시 확인한다.

import { useSyncExternalStore } from 'react';

/**
 * 받은 서버 시각(serverNow)마다 이 기기 시계와의 차이(ms). 처음 본 순간에 한 번만 잰다.
 * 다른 화면에 갔다가 뒤로 오면 예전에 받은 화면이 그대로 다시 보인다(Activity). 그때 다시 재면 떠나 있던 시간만큼 시계가 늦어진다
 */
const offsets = new Map<string, number>();

/** 서버 시각으로 본 "지금". 폰 시계가 틀려도 받은 서버 시각에서 흐른 시간만큼 간다 */
export function serverClock(serverNow: string, deviceNow: number = Date.now()): Date {
  let offset = offsets.get(serverNow);
  if (offset === undefined) {
    offset = Date.parse(serverNow) - deviceNow;
    offsets.set(serverNow, offset);
  }
  return new Date(deviceNow + offset);
}

/**
 * 지금 시각에 따라 달라지는 값. 1초마다 다시 보고 값이 바뀔 때만 다시 그린다.
 * 처음에는 받은 서버 시각 그대로 계산해서 서버가 그린 화면과 같다.
 * read는 글자·숫자·참거짓만 돌려준다(객체를 새로 만들면 볼 때마다 바뀐 것이 된다)
 */
export function useServerClock<T extends string | number | boolean>(
  serverNow: string,
  read: (now: Date) => T,
): T {
  return useSyncExternalStore(
    everySecond,
    () => read(serverClock(serverNow)),
    () => read(new Date(serverNow)),
  );
}

function everySecond(onChange: () => void): () => void {
  const id = setInterval(onChange, 1000);
  return () => clearInterval(id);
}
