// 서버 시각으로 가는 시계(손 점검 30번). 화면이 1초마다 다시 읽는 것은 E2E(tests/e2e/time-passing.spec.ts)가 본다

import { describe, expect, it } from 'vitest';

import { serverClock } from './server-clock';

const MINUTE = 60_000;
const at = (iso: string) => Date.parse(iso);

describe('서버 시각으로 가는 시계', () => {
  it('폰 시계가 틀려도 받은 서버 시각에서 흐른 시간만큼 간다', () => {
    const serverNow = '2026-12-26T09:00:00.000Z';
    // 두 시간 느린 폰
    const received = at('2026-12-26T07:00:00.000Z');
    expect(serverClock(serverNow, received).toISOString()).toBe(serverNow);
    expect(serverClock(serverNow, received + 5 * MINUTE).toISOString()).toBe(
      '2026-12-26T09:05:00.000Z',
    );
  });

  it('다른 화면에 있다가 돌아와도(뒤로 가기) 떠나 있던 시간이 빠지지 않는다', () => {
    const serverNow = '2026-12-26T10:00:00.000Z';
    const received = at('2026-12-26T10:00:00.000Z');
    serverClock(serverNow, received);
    // 1시간 뒤 같은 화면이 예전에 받은 서버 시각 그대로 다시 보인다
    expect(serverClock(serverNow, received + 60 * MINUTE).toISOString()).toBe(
      '2026-12-26T11:00:00.000Z',
    );
  });

  it('화면을 새로 받으면 새 서버 시각으로 다시 맞춘다', () => {
    const device = at('2026-12-26T12:00:00.000Z');
    serverClock('2026-12-26T12:00:00.000Z', device);
    // 10분 뒤 새로 받은 서버 시각이 이 기기 시계보다 1분 빠르다
    const refreshed = '2026-12-26T12:11:00.000Z';
    expect(serverClock(refreshed, device + 10 * MINUTE).toISOString()).toBe(refreshed);
    expect(serverClock(refreshed, device + 12 * MINUTE).toISOString()).toBe(
      '2026-12-26T12:13:00.000Z',
    );
  });
});
