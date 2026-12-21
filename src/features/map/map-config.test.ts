import { describe, expect, it } from 'vitest';

import { kakaoMapSdkUrl, MAP_INITIAL_LEVEL, mapStage } from './map-config';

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
