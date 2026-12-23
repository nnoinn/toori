import { describe, expect, it } from 'vitest';

import { AREA_SOURCE, kakaoMapSdkUrl, MAP_INITIAL_LEVEL, mapStage } from './map-config';

describe('kakaoMapSdkUrl', () => {
  it('직접 불러오기(autoload=false)와 마커 묶기(clusterer)를 켠 SDK 주소를 만든다', () => {
    const url = new URL(kakaoMapSdkUrl('test-key'));
    expect(url.origin + url.pathname).toBe('https://dapi.kakao.com/v2/maps/sdk.js');
    expect(url.searchParams.get('appkey')).toBe('test-key');
    expect(url.searchParams.get('autoload')).toBe('false');
    expect(url.searchParams.get('libraries')).toBe('clusterer');
  });
});

describe('확대 단계마다 보일 것 (12/19 회의)', () => {
  it('처음 화면은 동 경계와 핀이다', () => {
    expect(mapStage(MAP_INITIAL_LEVEL)).toBe('dong');
  });

  it('6까지 동·핀, 7~8은 구 묶음, 9부터 시·군 묶음', () => {
    const stages = [1, 6, 7, 8, 9, 14].map(mapStage);
    expect(stages).toEqual(['dong', 'dong', 'gu', 'gu', 'city', 'city']);
  });
});

describe('경계 자료의 출처 표시 (C-201)', () => {
  // 자료를 쓰는 조건(CC BY 4.0)이라 지도에서 빠지면 안 된다. 만든 곳과 이용 조건을 모두 적는다
  it.each(['통계청 SGIS', 'vuski/admdongkor', 'CC BY 4.0'])('지도에 "%s"를 적는다', (text) => {
    expect(AREA_SOURCE.label).toContain(text);
  });

  it('누르면 자료의 이용 조건 전문으로 간다', () => {
    expect(AREA_SOURCE.url).toBe('https://github.com/vuski/admdongkor/blob/master/LICENSE-DATA');
  });
});
