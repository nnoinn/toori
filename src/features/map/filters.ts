// 홈 필터 값 (J5, C-206). 주소창에 key로 둔다. 예: /?category=hair&service=cut&price=20000-50000&discount=30
// 업종·서비스 종류·시간대·할인율 선택지는 모두 정책 폴더(src/server/policy, #48)에서 가져온다(D7).
// 가격은 할인가의 최저가·최고가를 손님이 직접 적는다(12/19 회의, price-range.ts).
// 시간대는 여러 개 고른다(D7). 할인율은 "N% 이상" 하나만 고른다(10/25 결정, #95 리뷰).
// 지역은 위쪽 동네 버튼(J2, D24)으로 고른다.

import type { SearchValue } from '@/lib/search-params';
import {
  DISCOUNT_RATE_OPTIONS,
  serviceTypesOf,
  SHOP_CATEGORIES,
  TIME_FILTER_RANGES,
  type DiscountRate,
  type ServiceType,
  type ShopCategory,
} from '@/server/policy';

import {
  ANY_PRICE,
  hasPriceRange,
  parsePriceParam,
  priceParam,
  type PriceRange,
} from './price-range';

export type TimeRangeKey = (typeof TIME_FILTER_RANGES)[number]['key'];

export type HomeFilters = {
  /** 고른 업종. 없으면 전체 */
  category: ShopCategory | null;
  /** 고른 서비스 종류. 업종을 골랐을 때만, 그 업종의 것만 */
  services: ServiceType[];
  /** 할인가 범위(원). 적은 값도 포함한다 */
  price: PriceRange;
  /** 서비스 시작 시각 구간(여러 개) */
  times: TimeRangeKey[];
  /** 최소 할인율("N% 이상"). 없으면 전체 */
  minDiscount: DiscountRate | null;
};

export const EMPTY_FILTERS: HomeFilters = {
  category: null,
  services: [],
  price: ANY_PRICE,
  times: [],
  minDiscount: null,
};

/** 할인율 선택지. 가장 큰 값은 그 값뿐이라 "이상"을 붙이지 않는다. 예: 10% 이상 … 40% 이상, 50% */
export const MIN_DISCOUNT_OPTIONS = DISCOUNT_RATE_OPTIONS.map((rate) => ({
  rate,
  label: rate === Math.max(...DISCOUNT_RATE_OPTIONS) ? `${rate}%` : `${rate}% 이상`,
}));

export const FILTER_PARAMS = {
  category: 'category',
  service: 'service',
  price: 'price',
  time: 'time',
  discount: 'discount',
} as const;

/** 주소창 ? 뒤 글자 → parseFilters·parseSort가 읽는 모양(같은 이름이 여러 번이면 배열) */
export function searchToParams(search: string): Record<string, SearchValue> {
  const params: Record<string, SearchValue> = {};
  for (const [key, value] of new URLSearchParams(search)) {
    const prev = params[key];
    params[key] = prev === undefined ? value : [...(Array.isArray(prev) ? prev : [prev]), value];
  }
  return params;
}

function asList(value: SearchValue): string[] {
  if (value === undefined) return [];
  return Array.isArray(value) ? value : [value];
}

/** 주소창 값 중 허용된 것만, 중복 없이, 처음 나온 순서대로 */
function pickAllowed<T extends string | number>(
  value: SearchValue,
  allowed: readonly T[],
  read: (raw: string) => T | string | number = (raw) => raw,
): T[] {
  const picked: T[] = [];
  for (const raw of asList(value)) {
    const candidate = read(raw);
    const match = allowed.find((item) => item === candidate);
    if (match !== undefined && !picked.includes(match)) picked.push(match);
  }
  return picked;
}

function isCategory(value: string): value is ShopCategory {
  return SHOP_CATEGORIES.some((category) => category.key === value);
}

const TIME_KEYS = TIME_FILTER_RANGES.map((range) => range.key);

/** 주소창 값을 읽는다. 목록에 없는 값과 고른 업종에 없는 서비스 종류는 버린다 */
export function parseFilters(params: Record<string, SearchValue>): HomeFilters {
  const rawCategory = asList(params[FILTER_PARAMS.category])[0];
  const category = rawCategory && isCategory(rawCategory) ? rawCategory : null;
  const services = category
    ? pickAllowed<ServiceType>(
        params[FILTER_PARAMS.service],
        serviceTypesOf(category).map((type) => type.key),
      )
    : [];
  return {
    category,
    services,
    price: parsePriceParam(asList(params[FILTER_PARAMS.price])),
    times: pickAllowed(params[FILTER_PARAMS.time], TIME_KEYS),
    // 할인율은 하나만. 여러 개가 오면 첫 번째 맞는 값
    minDiscount:
      pickAllowed(params[FILTER_PARAMS.discount], DISCOUNT_RATE_OPTIONS, (raw) =>
        /^\d+$/.test(raw) ? Number(raw) : raw,
      )[0] ?? null,
  };
}

/** 필터를 주소창 값으로 바꾼다. 필터가 아닌 다른 값은 그대로 둔다 */
export function applyFiltersToSearch(
  current: URLSearchParams,
  filters: HomeFilters,
): URLSearchParams {
  const next = new URLSearchParams(current);
  for (const param of Object.values(FILTER_PARAMS)) next.delete(param);
  if (filters.category) {
    next.set(FILTER_PARAMS.category, filters.category);
    for (const service of filters.services) next.append(FILTER_PARAMS.service, service);
  }
  const price = priceParam(filters.price);
  if (price) next.set(FILTER_PARAMS.price, price);
  for (const time of filters.times) next.append(FILTER_PARAMS.time, time);
  if (filters.minDiscount !== null) next.set(FILTER_PARAMS.discount, String(filters.minDiscount));
  return next;
}

/** 업종을 바꾸면 서비스 종류 선택은 비운다(업종마다 목록이 달라서) */
export function selectCategory(filters: HomeFilters, category: ShopCategory | null): HomeFilters {
  return filters.category === category ? filters : { ...filters, category, services: [] };
}

function toggle<T>(list: readonly T[], item: T): T[] {
  return list.includes(item) ? list.filter((value) => value !== item) : [...list, item];
}

export function toggleService(filters: HomeFilters, service: ServiceType): HomeFilters {
  return { ...filters, services: toggle(filters.services, service) };
}

/** 할인가 범위를 적는다. ANY_PRICE면 제한이 없다 */
export function setPriceRange(filters: HomeFilters, price: PriceRange): HomeFilters {
  return { ...filters, price };
}

export function toggleTime(filters: HomeFilters, time: TimeRangeKey): HomeFilters {
  return { ...filters, times: toggle(filters.times, time) };
}

/** 최소 할인율을 고른다. null이면 전체 */
export function selectMinDiscount(
  filters: HomeFilters,
  minDiscount: DiscountRate | null,
): HomeFilters {
  return { ...filters, minDiscount };
}

/**
 * 목록 위 빠른 고르기 칩의 할인율("30% 이상", 11/18 정찬형). 할인율 선택지(정책값 DISCOUNT_RATE_OPTIONS) 중 하나라
 * 선택지가 바뀌어 30이 없어지면 타입 검사에서 걸린다
 */
export const QUICK_MIN_DISCOUNT: DiscountRate = 30;

/** "30% 이상" 칩: 이미 30% 이상이면 전체로, 아니면(전체·다른 할인율) 30% 이상으로. 다른 필터는 그대로 */
export function toggleQuickDiscount(filters: HomeFilters): HomeFilters {
  return selectMinDiscount(
    filters,
    filters.minDiscount === QUICK_MIN_DISCOUNT ? null : QUICK_MIN_DISCOUNT,
  );
}

/** 필터 버튼에 보여줄 고른 개수(업종 1 + 고른 버튼 수 + 가격 1 + 할인율 1). 가격은 두 칸을 다 적어도 1이다 */
export function countActiveFilters(filters: HomeFilters): number {
  return (
    (filters.category ? 1 : 0) +
    filters.services.length +
    (hasPriceRange(filters.price) ? 1 : 0) +
    filters.times.length +
    (filters.minDiscount !== null ? 1 : 0)
  );
}
