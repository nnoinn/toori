// 시간대 등록 화면을 연 사이 고른 서비스가 바뀌었는지 DB에서 본다 (SLOT-20). 서버에서만 부른다.
// 저장은 공통 createSlotWindows가 하므로 비교와 저장이 한 트랜잭션은 아니다. 그 짧은 사이에 바뀐 값은 지금 메뉴 값으로 저장된다

import 'server-only';

import { z } from 'zod';

import type { getDb } from '@/db';
import { canHandleDesigner } from '@/server/auth';

import { selectMenus } from '../../settings/menu/menu-store';
import type { ShopScope } from '../../shop-scope';
import { menuChangedMessage } from '../seen-menu';

const menuIdsSchema = z.array(z.looseObject({ menuId: z.string() }));
const chosenSchema = z.object({ menus: menuIdsSchema });

/**
 * 고른 서비스(input.menus) 중 화면에서 본 값(seen, SeenMenu[])과 지금 메뉴가 다른 것이 있으면 알리는 문구, 없으면 null.
 * 숨겼거나 내가 다룰 수 없는 메뉴, 모양이 틀린 입력은 비교하지 않는다. createSlotWindows가 이유와 함께 막는다
 */
export async function windowMenusChanged(
  db: Pick<ReturnType<typeof getDb>, 'select'>,
  scope: ShopScope,
  input: unknown,
  seen: unknown,
): Promise<string | null> {
  const chosen = chosenSchema.safeParse(input);
  if (!chosen.success) return null;
  const chosenIds = new Set(chosen.data.menus.map((menu) => menu.menuId));
  const seenList = menuIdsSchema.safeParse(seen);
  const seenById = new Map((seenList.data ?? []).map((menu) => [menu.menuId, menu]));

  const menus = await selectMenus(db, scope.shopId);
  return menuChangedMessage(
    menus
      .filter(
        (menu) =>
          chosenIds.has(menu.id) && !menu.hidden && canHandleDesigner(scope, menu.designerId),
      )
      .map((menu) => ({ seen: seenById.get(menu.id), current: menu })),
  );
}
