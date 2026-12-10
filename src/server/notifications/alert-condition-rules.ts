// 조건 알림(C-604, 연결 26 #750) 입력 검사와 정리. 저장 함수(alert-conditions.ts)가 쓰고, DB 없이 돈다.
// 비운 칸(빈 목록·null)은 "상관없음"이다. 모든 칸이 "상관없음"이면 막는다(#750 Q2).

import { z } from 'zod';

import { REGIONS } from '@/features/map/regions';
import { fail, ok, type Result } from '@/lib/result';
import {
  DISCOUNT_RATE_OPTIONS,
  type DiscountRate,
  SHOP_CATEGORY_KEYS,
  type ShopCategory,
  TIME_FILTER_RANGES,
} from '@/server/policy';

import { ALERT_CONDITION_ERRORS } from './errors';

/** 요일. 0(일)~6(토), 한국 시간 기준 */
const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6] as const;
/** 서비스 시작 시각 구간 키. 목록 필터와 같다(오전·오후·저녁) */
const TIME_RANGE_KEYS = TIME_FILTER_RANGES.map((range) => range.key);
const REGION_CODES = new Set(REGIONS.map((region) => region.code));
/** DB integer 열이 담을 수 있는 가장 큰 값 */
const INT_MAX = 2_147_483_647;

export type AlertTimeRange = (typeof TIME_FILTER_RANGES)[number]['key'];

/** 조건 알림 칸. 비우면(빈 목록·null) 상관없음 */
export type AlertConditionInput = {
  /** 요일 0(일)~6(토). 빈 목록이면 모든 요일 */
  weekdays: number[];
  /** 서비스 시작 시각 구간. 빈 목록이면 모든 시간 */
  timeRanges: AlertTimeRange[];
  /** 최대 판매가(원, 1 이상 정수) */
  maxSalePrice: number | null;
  /** 동네(동네 고르기 목록 REGIONS의 시·군·구 코드 하나) */
  sigunguCode: string | null;
  /** 업종 */
  category: ShopCategory | null;
  /** 최소 할인율(%) */
  minDiscountRate: DiscountRate | null;
};

/** 저장된 조건 알림 */
export type AlertCondition = AlertConditionInput & {
  id: string;
  createdAt: Date;
  updatedAt: Date;
};

const inputSchema = z.object({
  weekdays: z.array(z.literal(WEEKDAYS)).max(WEEKDAYS.length * 2),
  timeRanges: z.array(z.enum(TIME_RANGE_KEYS)).max(TIME_RANGE_KEYS.length * 2),
  maxSalePrice: z.number().int().min(1).max(INT_MAX).nullable(),
  sigunguCode: z.string().max(10).nullable(),
  category: z.enum(SHOP_CATEGORY_KEYS).nullable(),
  minDiscountRate: z.literal(DISCOUNT_RATE_OPTIONS).nullable(),
});

/** 모든 칸이 상관없음인지 */
export function isEmptyCondition(input: AlertConditionInput): boolean {
  return (
    input.weekdays.length === 0 &&
    input.timeRanges.length === 0 &&
    input.maxSalePrice === null &&
    input.sigunguCode === null &&
    input.category === null &&
    input.minDiscountRate === null
  );
}

/**
 * 화면에서 받은 조건을 검사하고 정리한다. 요일·시간대는 겹침을 없애고 목록 순서(일~토, 오전·오후·저녁)로 맞춘다.
 * 목록에 없는 값이면 INVALID_INPUT, 목록에 없는 동네면 INVALID_REGION, 모든 칸이 상관없음이면 EMPTY_CONDITION
 */
export function parseAlertConditionInput(input: unknown): Result<AlertConditionInput> {
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return fail('INVALID_INPUT', ALERT_CONDITION_ERRORS.INVALID_INPUT);
  const value = parsed.data;
  if (value.sigunguCode !== null && !REGION_CODES.has(value.sigunguCode)) {
    return fail('INVALID_REGION', ALERT_CONDITION_ERRORS.INVALID_REGION);
  }

  const condition: AlertConditionInput = {
    weekdays: WEEKDAYS.filter((day) => value.weekdays.includes(day)),
    timeRanges: TIME_RANGE_KEYS.filter((key) => value.timeRanges.includes(key)),
    maxSalePrice: value.maxSalePrice,
    sigunguCode: value.sigunguCode,
    category: value.category,
    minDiscountRate: value.minDiscountRate,
  };
  if (isEmptyCondition(condition)) {
    return fail('EMPTY_CONDITION', ALERT_CONDITION_ERRORS.EMPTY_CONDITION);
  }
  return ok(condition);
}
