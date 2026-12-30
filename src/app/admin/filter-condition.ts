// 운영자 목록 거르기와 정렬의 DB 조건(#1075). 값은 list-filter.ts·list-sort.ts가 주소에서 읽는다

import 'server-only';

import { and, asc, desc, eq, gte, lt, max, type SQL, sql, type SQLWrapper } from 'drizzle-orm';

import type { getDb } from '@/db';
import { shops } from '@/db/schema';
import { findRegion, regionFullName } from '@/features/map/regions';

import { type ListFilters, toKstRange } from './list-filter';
import type { SortDirection } from './list-sort';

type DbReader = Pick<ReturnType<typeof getDb>, 'select'>;

/**
 * 시각이 기간 안인지(한국 날짜로 시작일과 끝일을 모두 포함). 기간이 없으면 undefined(모두).
 * 열뿐 아니라 계산한 시각(예: 가장 최근 신고 시각)도 받는다
 */
export function isWithin(
  time: SQLWrapper,
  { from, to }: Pick<ListFilters, 'from' | 'to'>,
): SQL | undefined {
  const { start, end } = toKstRange(from ?? null, to ?? null);
  // 계산한 시각은 열이 아니라서 Date를 그대로 주면 드라이버가 읽지 못한다. 시각 열(shops.createdAt)과 같은 모양으로 바꿔 넘긴다
  const at = (date: Date) => sql.param(date, shops.createdAt);
  return and(start ? gte(time, at(start)) : undefined, end ? lt(time, at(end)) : undefined);
}

/** 샵이 그 시·군·구에 있는지. 지역이 없으면 undefined(모두). 조회에 shops가 있어야 한다 */
export function isInRegion(region: ListFilters['region']): SQL | undefined {
  return region ? eq(shops.sigunguCode, region) : undefined;
}

/** 그 열을 고른 순서로 */
export function sortedBy(column: SQLWrapper, direction: SortDirection): SQL {
  return direction === 'asc' ? asc(column) : desc(column);
}

export type RegionChoice = { code: string; name: string };

/** 고를 수 있는 지역: 샵이 있는 시·군·구를 이름 순으로. 심사 중이거나 탈퇴한 샵의 지역도 넣는다(지난 기록을 찾을 수 있게) */
export async function selectShopRegions(db: DbReader): Promise<RegionChoice[]> {
  const rows = await db
    .select({ code: shops.sigunguCode, sigungu: max(shops.sigungu) })
    .from(shops)
    .groupBy(shops.sigunguCode);
  return rows
    .map(({ code, sigungu }) => {
      const region = findRegion(code);
      return { code, name: region ? regionFullName(region) : (sigungu ?? code) };
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'ko') || a.code.localeCompare(b.code));
}
