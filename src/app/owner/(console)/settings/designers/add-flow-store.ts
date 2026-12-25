// 디자이너 더하기 흐름의 저장(S-414, 12/22 바꿈 #942). 서버 함수(actions.ts)가 트랜잭션 안에서 부른다.
// 메뉴 저장·디자이너 숨기기와 같이 샵 줄을 먼저 잠가서, 그사이 디자이너가 숨겨지거나 메뉴가 바뀌지 않게 차례로 돈다.

import 'server-only';

import { and, eq, isNull } from 'drizzle-orm';

import { getDb } from '@/db';
import { designers } from '@/db/schema';
import type { ShopCategory } from '@/server/policy';
import { lockShopRow } from '@/server/slots/same-time';

import { type MenuFieldErrors, type MenuValues, validateMenu } from '../menu/menu';
import { insertMenus, selectMenus, updateMenu } from '../menu/menu-store';
import { serviceMenuInput, type ServicePick, serviceRows } from './add-flow';

type Db = Pick<ReturnType<typeof getDb>, 'select' | 'insert' | 'update' | 'execute'>;

export type SaveServicesResult =
  | { ok: true; count: number }
  /** 고른 메뉴가 지금 '서비스 고르기'에 보일 메뉴가 아니다(다른 샵 메뉴, 그사이 숨겼거나 디자이너가 바뀐 메뉴) */
  | { ok: false; code: 'MENU_CHANGED' }
  /** 이 디자이너가 이 샵의 보이는 디자이너가 아니다 */
  | { ok: false; code: 'DESIGNER_NOT_FOUND' }
  /** 고친 정가·소요 시간이 메뉴 규칙에 맞지 않는 줄. 고른 순서대로, 맞는 줄은 null */
  | { ok: false; code: 'INVALID_INPUT'; rows: (MenuFieldErrors | null)[] };

/**
 * 고른 서비스를 이 디자이너의 메뉴로 만든다. 그 이름의 첫 메뉴를 본떠 하나 더 만들고 원래 메뉴는 그대로 둔다(DESIGNER-17).
 * 원장님 프로필(ownerProfile)이면 그 이름의 '정하지 않음' 메뉴를 옮긴다(이미 올린 매물은 그대로다).
 * 어느 쪽인지는 화면과 같은 규칙(serviceRows)으로 여기서 다시 정한다.
 * 확인을 모두 마친 뒤에만 저장하고, 저장하다 실패하면 던져서 트랜잭션이 옮기기와 만들기를 모두 되돌린다
 */
export async function saveServicesInDb(
  db: Db,
  shopId: string,
  category: ShopCategory,
  designerId: string,
  picks: readonly ServicePick[],
  ownerProfile: boolean,
): Promise<SaveServicesResult> {
  await lockShopRow(db, shopId);
  const [designer] = await db
    .select({ id: designers.id })
    .from(designers)
    .where(
      and(eq(designers.shopId, shopId), eq(designers.id, designerId), isNull(designers.hiddenAt)),
    );
  if (!designer) return { ok: false, code: 'DESIGNER_NOT_FOUND' };

  const rows = serviceRows(await selectMenus(db, shopId), designerId, ownerProfile);
  const byMenuId = new Map(rows.map((row) => [row.menu.id, row]));
  const moves: { menuId: string; values: MenuValues }[] = [];
  const copies: MenuValues[] = [];
  const errors: (MenuFieldErrors | null)[] = [];
  for (const pick of picks) {
    const row = byMenuId.get(pick.menuId);
    if (!row) return { ok: false, code: 'MENU_CHANGED' };
    const checked = validateMenu(category, serviceMenuInput(row, pick, designerId));
    errors.push(checked.ok ? null : checked.fieldErrors);
    if (!checked.ok) continue;
    if (row.action === 'move') moves.push({ menuId: row.menu.id, values: checked.data });
    else copies.push(checked.data);
  }
  if (errors.some((error) => error !== null)) {
    return { ok: false, code: 'INVALID_INPUT', rows: errors };
  }

  for (const move of moves) {
    const moved = await updateMenu(db, shopId, move.menuId, move.values);
    if (!moved.ok) throw new Error(`메뉴를 옮기지 못했어요: ${moved.code}`);
  }
  const added = await insertMenus(db, shopId, copies);
  if (!added.ok) throw new Error(`메뉴를 만들지 못했어요: ${added.code}`);
  return { ok: true, count: picks.length };
}
