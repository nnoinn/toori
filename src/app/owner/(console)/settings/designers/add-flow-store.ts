// 디자이너 더하기 흐름의 저장(S-414). 서버 함수(actions.ts)가 트랜잭션 안에서 부른다.
// 메뉴 저장·디자이너 숨기기와 같이 샵 줄을 먼저 잠가서, 그사이 디자이너가 숨겨지거나 메뉴가 바뀌지 않게 차례로 돈다.

import 'server-only';

import { and, eq, inArray, isNull } from 'drizzle-orm';

import { getDb } from '@/db';
import { designers, menus } from '@/db/schema';
import type { ShopCategory } from '@/server/policy';
import { lockShopRow } from '@/server/slots/same-time';

import { type MenuFieldErrors, type MenuValues, validateMenu } from '../menu/menu';
import { insertMenus, selectMenus } from '../menu/menu-store';
import { importedMenuInput, type MenuImportInput, type MenuMove } from './add-flow';

type Db = Pick<ReturnType<typeof getDb>, 'select' | 'insert' | 'update' | 'execute'>;

export type ImportMenusResult =
  | { ok: true; ids: string[] }
  /** 고른 메뉴가 이 샵의 보이는 메뉴가 아니다(다른 샵 메뉴, 그사이 숨긴 메뉴) */
  | { ok: false; code: 'MENU_CHANGED' }
  /** 이 디자이너가 이 샵의 보이는 디자이너가 아니다 */
  | { ok: false; code: 'DESIGNER_NOT_FOUND' }
  /** 고친 정가·소요 시간이 메뉴 규칙에 맞지 않는 줄. 고른 순서대로, 맞는 줄은 null */
  | { ok: false; code: 'INVALID_INPUT'; rows: (MenuFieldErrors | null)[] };

/**
 * 이 샵의 보이는 메뉴를 골라 이 디자이너의 새 메뉴로 복사한다(가져오기). 원래 메뉴는 그대로다.
 * 정가·소요 시간은 고친 값으로 메뉴 규칙(validateMenu)을 다시 보고, 디자이너는 메뉴 저장과 같이 보이는 디자이너인지 본다.
 * 하나라도 안 되면 아무것도 저장하지 않는다
 */
export async function importMenusInDb(
  db: Db,
  shopId: string,
  category: ShopCategory,
  designerId: string,
  items: readonly MenuImportInput[],
): Promise<ImportMenusResult> {
  await lockShopRow(db, shopId);
  const shopMenus = await selectMenus(db, shopId);
  const byId = new Map(shopMenus.filter((menu) => !menu.hidden).map((menu) => [menu.id, menu]));
  const values: MenuValues[] = [];
  const rows: (MenuFieldErrors | null)[] = [];
  for (const item of items) {
    const source = byId.get(item.menuId);
    if (!source) return { ok: false, code: 'MENU_CHANGED' };
    const checked = validateMenu(category, importedMenuInput(source, item, designerId));
    rows.push(checked.ok ? null : checked.fieldErrors);
    if (checked.ok) values.push(checked.data);
  }
  if (rows.some((row) => row !== null)) return { ok: false, code: 'INVALID_INPUT', rows };
  const saved = await insertMenus(db, shopId, values);
  if (!saved.ok) return { ok: false, code: 'DESIGNER_NOT_FOUND' };
  return { ok: true, ids: saved.ids };
}

export type MoveMenusResult =
  | { ok: true; count: number }
  /** 옮길 메뉴가 이 샵의 보이는 '정하지 않음' 메뉴가 아니다(다른 샵 메뉴, 그사이 디자이너를 정했거나 숨긴 메뉴) */
  | { ok: false; code: 'MENU_CHANGED' }
  /** 옮겨 갈 디자이너가 이 샵의 보이는 디자이너가 아니다 */
  | { ok: false; code: 'DESIGNER_NOT_FOUND' };

/**
 * '정하지 않음' 메뉴를 고른 디자이너에게 옮긴다(디자이너 이름·id만 바뀐다). 이미 올린 매물은 그대로다.
 * 하나라도 안 되면 아무것도 바꾸지 않는다
 */
export async function moveUnassignedMenusInDb(
  db: Db,
  shopId: string,
  moves: readonly MenuMove[],
): Promise<MoveMenusResult> {
  await lockShopRow(db, shopId);
  const designerIds = [...new Set(moves.map((move) => move.designerId))];
  const found = await db
    .select({ id: designers.id, name: designers.name })
    .from(designers)
    .where(
      and(
        eq(designers.shopId, shopId),
        inArray(designers.id, designerIds),
        isNull(designers.hiddenAt),
      ),
    );
  if (found.length !== designerIds.length) return { ok: false, code: 'DESIGNER_NOT_FOUND' };

  const menuIds = moves.map((move) => move.menuId);
  const open = await db
    .select({ id: menus.id })
    .from(menus)
    .where(
      and(
        eq(menus.shopId, shopId),
        inArray(menus.id, menuIds),
        isNull(menus.designerId),
        isNull(menus.hiddenAt),
      ),
    );
  if (open.length !== menuIds.length) return { ok: false, code: 'MENU_CHANGED' };

  for (const designer of found) {
    const ids = moves.filter((move) => move.designerId === designer.id).map((move) => move.menuId);
    await db
      .update(menus)
      .set({ designerId: designer.id, designerName: designer.name })
      .where(and(eq(menus.shopId, shopId), inArray(menus.id, ids)));
  }
  return { ok: true, count: moves.length };
}
