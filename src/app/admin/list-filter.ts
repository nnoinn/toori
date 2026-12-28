// 운영자 목록의 거르기 값(#1075): 기간(한국 날짜)과 지역(시·군·구). 주소 ?from=&to=&region=에 적는다.
// DB 조건은 filter-condition.ts, 화면 칸은 filter-form.tsx에 있다

import { z } from 'zod';

import { findRegion } from '@/features/map/regions';
import { kstToUtc } from '@/lib/time';

/** 기간. 시작일과 끝일을 모두 포함하고, 없는 쪽은 거르지 않는다 */
export type DateRange = { from: string | null; to: string | null };

/** 목록 조회가 받는 거르기 값. region은 시·군·구 코드이고, 없는 것은 거르지 않는다 */
export type ListFilters = Partial<DateRange> & { region?: string | null };

// 0001년이나 9999년처럼 DB가 읽지 못하거나 뜻이 없는 해는 받지 않는다
const daySchema = z.iso.date().regex(/^20\d\d-/);

function toDay(value: string | undefined): string | null {
  const parsed = daySchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** 주소 값 → 기간. 없는 날짜는 거르지 않는다. 시작일이 끝일보다 늦으면 두 날을 바꿔서 본다 */
export function toDateRange(from: string | undefined, to: string | undefined): DateRange {
  const range = { from: toDay(from), to: toDay(to) };
  if (range.from && range.to && range.from > range.to) return { from: range.to, to: range.from };
  return range;
}

/** 주소 값 → 시·군·구 코드. 동네 목록에 없는 코드면 거르지 않는다 */
export function toRegionCode(value: string | undefined): string | null {
  return findRegion(value ?? '')?.code ?? null;
}

// 한국은 서머타임이 없어서 하루는 늘 24시간이다
const DAY_MS = 24 * 60 * 60 * 1000;

/** 기간(한국 날짜) → [시작일 0시, 끝일 다음 날 0시). 없는 쪽은 null */
export function toKstRange(
  from: string | null,
  to: string | null,
): { start: Date | null; end: Date | null } {
  const midnight = (date: string) => {
    const [year, month, day] = date.split('-').map(Number);
    return kstToUtc({ year, month, day, hour: 0, minute: 0 });
  };
  return {
    start: from ? midnight(from) : null,
    end: to ? new Date(midnight(to).getTime() + DAY_MS) : null,
  };
}
