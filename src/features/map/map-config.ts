// 홈 지도 설정 (J3, X-503·C-201). 화면 코드에서 쓴다.

/** 첫 확대 정도. 카카오 레벨(숫자가 작을수록 확대). 6이면 동네 하나가 화면에 들어온다(10/24) */
export const MAP_INITIAL_LEVEL = 6;

/** 지도 이동·확대가 끝나고 이만큼 더 움직이지 않으면 보이는 영역을 알린다(요청이 너무 잦지 않게) */
export const MAP_BOUNDS_DEBOUNCE_MS = 300;

/**
 * 지도를 이만큼 기다려도 열리지 않으면 못 연 것으로 보고 안내를 보여 준다. 광고 차단 기능이 지도 본체만 막으면
 * 실패했다는 알림이 오지 않아서 회색 칸으로 남는다. 늦게라도 열리면 지도로 바뀐다
 */
export const MAP_LOAD_TIMEOUT_MS = 10_000;

/** 지도를 열지 못했을 때 목록이 보여 줄 범위(위도·경도 폭). PC에서 지도를 처음 열면 보이는 만큼(약 6 × 7km)이다 */
export const MAP_FALLBACK_SPAN = { lat: 0.053, lng: 0.079 } as const;

/**
 * 이 레벨 이상(여러 구가 보일 만큼 멀리서 볼 때)에서는 핀 대신 시·군·구마다 하나씩 묶어 매물 수를 보여준다(#204).
 * 7이면 상록구·단원구가 한 화면에 들어온다. 묶음을 누르면 MAP_INITIAL_LEVEL로 확대한다
 */
export const MAP_REGION_GROUP_MIN_LEVEL = 7;

/**
 * 이 레벨 이상(여러 시·군이 보일 만큼 멀리서 볼 때)에서는 구 대신 시·군마다 하나씩 묶는다(12/19 회의).
 * 8까지는 안산시 하나가 화면을 채워 구로 나눠 볼 만하고, 9부터는 구 이름표가 서로 붙어 읽기 어렵다.
 * 구가 여럿인 시의 묶음을 누르면 이보다 한 단계 가까운 레벨(구 단계)로 확대한다
 */
export const MAP_CITY_GROUP_MIN_LEVEL = 9;

/**
 * 핀은 한 화면에 이만큼까지 찍는다. 샵이 더 많으면 잘라내지 않고 가까이서도 시·군·구마다 매물 수를 보여 준다(#1012 손-3).
 * 핀을 그리는 동안 화면이 멈추는데, 카카오 지도로 재니 PC에서 500곳은 0.3초, 1,000곳은 0.9초였다(12/26)
 */
export const MAP_PIN_LIMIT = 500;

/** 지도 확대 단계. city: 시·군 경계와 묶음, gu: 구 경계와 묶음, dong: 동 경계와 핀 */
export type MapStage = 'city' | 'gu' | 'dong';

/** 카카오 확대 레벨(숫자가 클수록 멀리)에서 무엇을 보일지 */
export function mapStage(level: number): MapStage {
  if (level >= MAP_CITY_GROUP_MIN_LEVEL) return 'city';
  if (level >= MAP_REGION_GROUP_MIN_LEVEL) return 'gu';
  return 'dong';
}

/** 경계선 모양. 얇은 회색이고, 시·군은 실선, 그 안의 구와 동은 점선이다(12/19 회의) */
export const AREA_BORDER = {
  city: { strokeWeight: 1, strokeOpacity: 0.7, strokeStyle: 'solid' },
  gu: { strokeWeight: 1.5, strokeOpacity: 0.7, strokeStyle: 'shortdash' },
  dong: { strokeWeight: 1.5, strokeOpacity: 0.6, strokeStyle: 'shortdash' },
} as const;

/**
 * 구·시·군 단계에서 매물이 있는 지역의 둘레. 이웃한 두 구(단원구·상록구)가 또렷하게 나뉘어 보이게(12/23 nnoinn),
 * 길과 글자에 묻히지 않도록 흰 선을 굵게 깔고 그 위에 투리 초록 선을 그린다. 동은 촘촘해서 위의 얇은 점선만 쓴다
 */
export const SHOP_AREA_OUTLINE = {
  under: { strokeWeight: 6, strokeOpacity: 0.9, strokeStyle: 'solid' },
  line: { strokeWeight: 3, strokeOpacity: 1, strokeStyle: 'solid' },
} as const;

/** 매물이 있는 지역을 칠하는 진하기(0~1). 글자와 핀이 잘 읽히게 아주 연하게 */
export const AREA_FILL_OPACITY = 0.1;

/** 경계 자료의 출처 표시(CC BY 4.0, 공공누리 제1유형의 의무). 지도 구석에 작게 적고, 누르면 전체 문구가 있는 곳으로 간다 */
export const AREA_SOURCE = {
  label: '경계: 통계청 SGIS · vuski/admdongkor (CC BY 4.0)',
  url: 'https://github.com/vuski/admdongkor/blob/master/LICENSE-DATA',
} as const;

/** 가까이서 볼 때 같은 건물처럼 거의 겹치는 핀만 숫자로 묶는 거리(화면 픽셀, 카카오 기본 60보다 작게, #204) */
export const MAP_OVERLAP_GRID_SIZE = 24;

export function kakaoMapSdkUrl(appKey: string): string {
  const url = new URL('https://dapi.kakao.com/v2/maps/sdk.js');
  url.searchParams.set('appkey', appKey);
  url.searchParams.set('autoload', 'false');
  url.searchParams.set('libraries', 'clusterer');
  return url.toString();
}
