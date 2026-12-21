// 고객이 고를 수 있는 동네 목록 (C-102, #16 R5, 전국 시·군·구 #200).
// code는 shops.sigungu_code와 같은 시·군·구 코드(법정동 코드 앞 5자리, X-502)다.
// 목록 자체(region-data.ts)는 scripts/build-regions.mjs가 만든다. 행정구역이 바뀌면 그 스크립트를 다시 돌린다.
// 화면 코드에서도 쓰므로 서버 전용이 아니다.

import { REGION_SIDOS } from './region-data';

export type Region = {
  /** 시·군·구 코드. 예: 41271 */
  code: string;
  /** 화면에 짧게 보여줄 이름. 예: 상록구 */
  name: string;
  /** shops.sigungu와 같은 이름. 예: 안산시 상록구, 종로구. 시·군·구가 없는 세종은 세종특별자치시 */
  sigungu: string;
  /** 시·도 이름. 예: 경기도 */
  sido: string;
  /** 동네를 골랐을 때 지도·거리 계산의 기준점(WGS84) */
  center: { lat: number; lng: number };
};

/** 시·도 하나와 그 안의 시·군·구(동네 고르기의 첫 단계) */
export type RegionSido = {
  /** 시·도 코드(법정동 코드 앞 2자리). 예: 41 */
  code: string;
  /** 예: 경기도 */
  name: string;
  regions: readonly Region[];
};

export { REGION_SIDOS };

/** 전국 시·군·구. 시·도는 이름 순서, 그 안에서는 코드 순서(관심 동네를 돌려주는 순서). 고르는 화면은 이름 순서로 보여 준다 */
export const REGIONS: readonly Region[] = REGION_SIDOS.flatMap((sido) => sido.regions);

const BY_CODE = new Map(REGIONS.map((region) => [region.code, region]));

export function findRegion(code: string): Region | undefined {
  return BY_CODE.get(code);
}

/** 시·군 하나. 지도를 멀리서 볼 때 이 단위로 묶고 경계를 그린다(12/19 회의) */
export type City = {
  /** 안산시 41270, 서울시 11000, 시흥시 41390(구가 없으면 시·군·구 코드 그대로) */
  code: string;
  /** 지도에 짧게 보여줄 이름. 예: 안산시, 서울시, 기장군 */
  name: string;
  /** 이름표를 놓을 자리. 안의 구 중심들의 가운데 */
  center: { lat: number; lng: number };
  /** 안에 든 시·군·구 수. 1이면 구로 나뉘지 않는 시·군 */
  regionCount: number;
};

/** 옛 광주광역시의 자치구 5곳. 2026년 7월 통합으로 시·도 이름(전남광주통합특별시)에서는 '광주시'를 만들 수 없다 */
const GWANGJU_SIDO = '전남광주통합특별시';

/**
 * 그 시·군·구가 속한 시·군의 코드와 이름.
 * 일반구(안산시 단원구)는 앞의 시, 자치구(강남구)는 특별시·광역시, 나머지(시흥시·기장군·세종)는 그대로다.
 * 코드 앞자리만 보고 묶지 않는다. 영동군(43740)과 증평군(43745)처럼 앞 네 자리가 같은 다른 군이 있다
 */
function cityKeyOf(region: Region): Pick<City, 'code' | 'name'> {
  const [first, gu] = region.sigungu.split(' ');
  if (gu) return { code: `${region.code.slice(0, 4)}0`, name: first };
  const shortSido = region.sido.replace(/(특별자치|특별|광역)시$/, '시');
  if (first.endsWith('구')) {
    const name = region.sido === GWANGJU_SIDO ? '광주시' : shortSido;
    return { code: `${region.code.slice(0, 2)}000`, name };
  }
  return { code: region.code, name: first === region.sido ? shortSido : region.name };
}

const CITY_BY_REGION = new Map<string, City>();
{
  const byCity = new Map<string, { name: string; regions: Region[] }>();
  for (const region of REGIONS) {
    const { code, name } = cityKeyOf(region);
    const city = byCity.get(code) ?? { name, regions: [] };
    city.regions.push(region);
    byCity.set(code, city);
  }
  for (const [code, { name, regions }] of byCity) {
    const mean = (pick: (region: Region) => number) =>
      regions.reduce((sum, region) => sum + pick(region), 0) / regions.length;
    const center = { lat: mean((r) => r.center.lat), lng: mean((r) => r.center.lng) };
    const city: City = { code, name, center, regionCount: regions.length };
    for (const region of regions) CITY_BY_REGION.set(region.code, city);
  }
}

/** 시·군·구 코드가 속한 시·군. 목록에 없는 코드는 undefined */
export function findCity(regionCode: string): City | undefined {
  return CITY_BY_REGION.get(regionCode);
}

/** 여러 시·도에 같은 이름이 있는 시·군·구(중구·동구·서구·남구·북구·강서구·고성군) */
const SHARED_SIGUNGU = new Set(
  REGIONS.map((region) => region.sigungu).filter(
    (name, index, names) => names.indexOf(name) !== index,
  ),
);

/**
 * 문장·제목에 쓰는 동네 이름. 이름만으로 어느 동네인지 알 수 있게, 다른 시·도에도 같은 이름이 있으면 시·도를 앞에 붙인다.
 * 예: 안산시 단원구, 강남구, 부산광역시 중구
 */
export function regionFullName(region: Region): string {
  return SHARED_SIGUNGU.has(region.sigungu) ? `${region.sido} ${region.sigungu}` : region.sigungu;
}

/** 지금 영업하는 동네. 동네 고르기에서 시·도를 고르지 않고 바로 고를 수 있게 맨 위에 둔다(#200) */
export const FEATURED_REGIONS: readonly Region[] = ['41271', '41273'].map((code) => {
  const region = findRegion(code);
  if (!region) throw new Error(`동네 목록에 ${code}가 없어요`);
  return region;
});
