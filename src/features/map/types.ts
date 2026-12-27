// 지도·위치에서 같이 쓰는 타입. 화면과 서버 어디서나 쓴다.

/** WGS84 좌표 */
export type LatLng = { lat: number; lng: number };

/** 지도에서 보이는 영역. J4에서 이 영역 안의 매물을 조회한다 */
export type MapBounds = { sw: LatLng; ne: LatLng };

/** 지도에 보이는 영역과 확대 정도(카카오 레벨. 숫자가 클수록 멀리서 본다) */
export type MapView = { bounds: MapBounds; level: number };

/** 지도에 찍을 샵 하나(마커는 샵 단위, J3) */
export type MapShop = {
  shopId: string;
  name: string;
  lat: number;
  lng: number;
  /** 이 샵의 게시중 매물 수 */
  slotCount: number;
  /** 업종(업종별 핀 모양, #204). 매물 상세의 작은 지도처럼 없으면 기본 핀 */
  category?: 'hair' | 'nail_lash';
  /** 시·군·구 코드(멀리서 볼 때 매물이 있는 구를 칠한다) */
  sigunguCode?: string;
};

/** 시·군·구 하나에 보이는 매물 수. 멀리서 보거나 샵이 너무 많아 핀을 다 찍을 수 없으면 핀 대신 받는다(#1012 손-3) */
export type MapArea = {
  sigunguCode: string;
  slotCount: number;
  /** 그 매물들의 가운데. 늘 보이는 영역 안이다 */
  lat: number;
  lng: number;
};

/** 지도에 찍을 것: 샵마다 핀, 또는 시·군·구마다 매물 수(level은 이 수를 셀 때의 확대 정도) */
export type MapMarks =
  { kind: 'shops'; items: MapShop[] } | { kind: 'areas'; level: number; items: MapArea[] };
