// 정가 확인 목록(A-113) 조회. 운영자 화면에서만 쓰는 서버 코드라 화면 폴더에 둔다. 의심 매물을 고르는 규칙은 price-raises-store에 있다.
// 화면(page)이 ensureAdminPage()로 관리자를 확인한 뒤 부른다. db를 받아서 테스트(withRollback)에서 tx를 넘길 수 있다.

import 'server-only';

import type { getDb } from '@/db';
import {
  countPriceRaises,
  type PriceRaise,
  selectPriceRaiseRows,
} from '@/server/admin/price-raises-store';

import { ADMIN_PAGE_SIZE, type PageResult, toPage } from '../../lookup';

type DbReader = Pick<ReturnType<typeof getDb>, 'select' | 'selectDistinctOn'>;

/** 확인하지 않은 것부터, 늦게 올린 순으로 한 쪽(ADMIN_PAGE_SIZE)씩(#1010). unchecked는 전체 중 확인하지 않은 수 */
export async function selectPriceRaisePage(
  db: DbReader,
  now: Date,
  requestedPage = 1,
): Promise<PageResult<PriceRaise> & { unchecked: number }> {
  const { total, unchecked } = await countPriceRaises(db, now);
  const { page, pageCount, offset } = toPage(total, requestedPage);
  const rows = await selectPriceRaiseRows(db, now, { limit: ADMIN_PAGE_SIZE, offset });
  return { rows, total, unchecked, page, pageCount };
}
