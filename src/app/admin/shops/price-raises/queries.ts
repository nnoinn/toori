// 정가 확인 목록(A-113) 조회. 운영자 화면에서만 쓰는 서버 코드라 화면 폴더에 둔다. 의심 매물을 고르는 규칙은 price-raises-store에 있다.
// 화면(page)이 ensureAdminPage()로 관리자를 확인한 뒤 부른다. db를 받아서 테스트(withRollback)에서 tx를 넘길 수 있다.

import 'server-only';

import type { getDb } from '@/db';
import {
  countPriceRaises,
  type PriceRaise,
  selectPriceRaiseRows,
} from '@/server/admin/price-raises-store';

import type { ListSort } from '../../list-sort';
import { ADMIN_PAGE_SIZE, type PageResult, toPage } from '../../lookup';
import type { PriceRaiseSortColumn } from './format';

type DbReader = Pick<ReturnType<typeof getDb>, 'select' | 'selectDistinctOn'>;

/**
 * 확인하지 않은 것부터, 늦게 올린 순(sort로 바꾼다)으로 한 쪽(ADMIN_PAGE_SIZE)씩(#1010, #1075).
 * unchecked는 거른 것 중 확인하지 않은 수
 */
export async function selectPriceRaisePage(
  db: DbReader,
  now: Date,
  input: { region?: string | null; sort?: ListSort<PriceRaiseSortColumn>; page?: number } = {},
): Promise<PageResult<PriceRaise> & { unchecked: number }> {
  const { region } = input;
  const { total, unchecked } = await countPriceRaises(db, now, { region });
  const { page, pageCount, offset } = toPage(total, input.page ?? 1);
  const rows = await selectPriceRaiseRows(db, now, {
    region,
    oldestFirst: input.sort?.direction === 'asc',
    limit: ADMIN_PAGE_SIZE,
    offset,
  });
  return { rows, total, unchecked, page, pageCount };
}
