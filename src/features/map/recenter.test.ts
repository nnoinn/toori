import { describe, expect, it } from 'vitest';

import { shouldRecenter } from './recenter';

const DANWON = { lat: 37.3186, lng: 126.8155 };

describe('지도를 가운데로 옮길지 (3-1 점검 23번)', () => {
  it('처음 열 때와 동네·내 위치가 바뀌었을 때만 옮긴다', () => {
    expect(shouldRecenter(DANWON, null)).toBe(true);
    expect(shouldRecenter({ ...DANWON, lat: 37.3003 }, DANWON)).toBe(true);
    expect(shouldRecenter({ ...DANWON, lng: 126.8468 }, DANWON)).toBe(true);
  });

  it('매물을 보고 돌아왔을 때처럼 가운데가 그대로면 손님이 움직여 둔 자리를 지킨다', () => {
    // 화면이 다시 그려지면 값은 같고 객체만 새것이다
    expect(shouldRecenter({ ...DANWON }, DANWON)).toBe(false);
  });
});
