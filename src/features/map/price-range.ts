// 가격 직접 적기(C-206, 12/19 회의). 손님이 할인가의 최저가·최고가를 직접 적는다. 적은 값도 포함한다(이상·이하).
// 매물 목록·지도 필터(filters.ts)와 조건 알림(C-604, 최고가만)이 같은 규칙과 글을 쓴다. 화면 없이 테스트한다.

import { formatWon } from '@/lib/format';
import { PRICE_FILTER_RANGES } from '@/server/policy';

/** 할인가 범위(원). null이면 그쪽 제한이 없다 */
export type PriceRange = { min: number | null; max: number | null };

export const ANY_PRICE: PriceRange = { min: null, max: null };

/** 범위를 적었는지(하나라도) */
export function hasPriceRange({ min, max }: PriceRange): boolean {
  return min !== null || max !== null;
}

/** 가격 칸 아래의 안내 한 줄(필터·조건 알림). 틀리면 같은 자리에 아래 문구가 보인다 */
export const PRICE_RANGE_NOTE = '비워 두면 제한이 없어요.';

/** 최저가가 최고가보다 클 때 칸 아래에 보이는 한 줄(필터·조건 알림) */
export const PRICE_RANGE_REVERSED = '최저가가 최고가보다 커요. 다시 적어 주세요.';

/** 최저가가 최고가보다 큰지. 이런 범위는 저장하지 않고 칸 아래에 알려 준다 */
export function isPriceRangeReversed({ min, max }: PriceRange): boolean {
  return min !== null && max !== null && min > max;
}

/** 할인가가 범위 안인지. 적은 값도 포함한다 */
export function inPriceRange(price: number, { min, max }: PriceRange): boolean {
  return (min === null || price >= min) && (max === null || price <= max);
}

const isTenThousands = (won: number) => won % 10000 === 0;

/**
 * 짧은 글. 만 원 단위면 '2만~5만 원', 아니면 '15,000~50,000원'. 한쪽만 적었으면 '3만 원 이하', '25,000원 이상'.
 * 범위가 없으면 null
 */
export function priceRangeLabel({ min, max }: PriceRange): string | null {
  const one = (won: number) => (isTenThousands(won) ? `${won / 10000}만 원` : formatWon(won));
  if (min !== null && max !== null) {
    if (min === max) return one(min);
    return isTenThousands(min) && isTenThousands(max)
      ? `${min / 10000}만~${max / 10000}만 원`
      : `${min.toLocaleString('ko-KR')}~${formatWon(max)}`;
  }
  if (min !== null) return `${one(min)} 이상`;
  return max === null ? null : `${one(max)} 이하`;
}

/** 범위 → 주소창 값. 예: '20000-50000', '20000-'(최저가만), '-50000'(최고가만). 범위가 없으면 null */
export function priceParam(range: PriceRange): string | null {
  return hasPriceRange(range) ? `${range.min ?? ''}-${range.max ?? ''}` : null;
}

const PRICE_PARAM = /^(\d{1,7})?-(\d{1,7})?$/;

function readRange(raw: string): PriceRange | null {
  const match = PRICE_PARAM.exec(raw);
  if (!match) return null;
  // 비었거나 0이면 그쪽 제한이 없다(입력칸과 같은 규칙)
  const range = { min: Number(match[1]) || null, max: Number(match[2]) || null };
  return hasPriceRange(range) && !isPriceRangeReversed(range) ? range : null;
}

/**
 * 예전 주소의 가격 구간(price=30k_50k, 여러 개일 수 있다) → 범위. 버튼으로 고르던 때 저장하거나 보낸 주소도 열려야 한다.
 * 여러 개면 고른 구간이 모두 들어가는 가장 넓은 범위로 읽는다: 붙어 있는 구간(3만 원 미만 + 3~5만 원)은 똑같고,
 * 떨어진 구간은 사이가 더 보일 뿐 손님이 고른 매물이 빠지지 않는다.
 * 구간의 끝(5만 원)은 예전에는 빠졌지만 지금은 들어간다. 49,999원으로 읽으면 칸에 손님이 적지 않은 숫자가 보인다
 */
function readOldRanges(values: readonly string[]): PriceRange {
  const picked = PRICE_FILTER_RANGES.filter((range) => values.includes(range.key));
  if (picked.length === 0) return ANY_PRICE;
  const mins = picked.map((range) => range.min);
  const maxes = picked.map((range) => range.max);
  return {
    min: mins.includes(null) ? null : Math.min(...mins.map(Number)),
    max: maxes.includes(null) ? null : Math.max(...maxes.map(Number)),
  };
}

/** 주소창 값 → 범위. 모양이 틀리거나 최저가가 최고가보다 크면 버린다(제한 없음) */
export function parsePriceParam(values: readonly string[]): PriceRange {
  for (const raw of values) {
    const range = readRange(raw);
    if (range) return range;
  }
  return readOldRanges(values);
}
