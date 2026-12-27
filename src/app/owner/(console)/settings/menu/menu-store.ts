// 메뉴·가격표 읽기·저장 (DB, O3, S-106). 이 화면에서만 쓰는 서버 코드라 화면 폴더에 둔다.
// 화면이 부르는 'use server' 함수(actions.ts)가 권한·입력을 확인한 뒤 이 함수들을 부른다.
// db를 받아서 테스트(withRollback)에서도 같은 코드를 쓴다. 모든 함수는 shopId로 그 샵의 메뉴만 다룬다.
// 메뉴를 고치거나 숨겨도 매물은 등록 당시 값을 복사해 두었으므로 그대로다(#23 D12).

import 'server-only';

import { and, asc, eq, inArray, isNotNull, isNull, max, sql } from 'drizzle-orm';

import { getDb } from '@/db';
import { designers, menus, shops } from '@/db/schema';
import type { ExtraOption, ShopCategory } from '@/server/policy';
import { lockShopRow } from '@/server/slots/same-time';

import { EDITED_BY_OTHER } from '../../edited-by-other';
import { checkReorder } from '../reorder';
import type { MenuDesignerChoice, MenuValues } from './menu';
import { menuEditedByOther, openedMenu } from './menu-edit';

type Db = Pick<ReturnType<typeof getDb>, 'select' | 'insert' | 'update' | 'execute'>;

export type MenuItem = {
  id: string;
  serviceType: string;
  name: string;
  listPrice: number;
  durationMinutes: number;
  description: string | null;
  /** 디자이너 이름(S-110). 없으면 null */
  designerName: string | null;
  /** 디자이너(S-414). 비어 있으면 '정하지 않음' */
  designerId: string | null;
  /** 추가 요금 옵션(S-111 ①). 없으면 빈 목록 */
  extraOptions: ExtraOption[];
  hidden: boolean;
};

/** 그 샵의 그 메뉴만 고르는 조건. 다른 샵 메뉴를 건드리지 않게 고치는 문장마다 쓴다 */
const byShopAndId = (shopId: string, menuId: string) =>
  and(eq(menus.shopId, shopId), eq(menus.id, menuId));

/** 샵의 지금 업종. 샵이 없으면 null */
export async function selectShopCategory(
  db: Pick<Db, 'select'>,
  shopId: string,
): Promise<ShopCategory | null> {
  const [row] = await db
    .select({ category: shops.category })
    .from(shops)
    .where(eq(shops.id, shopId));
  return row ? (row.category as ShopCategory) : null;
}

/** 그 샵 원장님의 계정 id(owners.id). 매니저가 부른 AI 사진 읽기도 이 원장님의 한도로 센다 */
export async function selectShopOwnerId(
  db: Pick<Db, 'select'>,
  shopId: string,
): Promise<string | null> {
  const [row] = await db.select({ ownerId: shops.ownerId }).from(shops).where(eq(shops.id, shopId));
  return row?.ownerId ?? null;
}

/** 샵의 메뉴. 보이는 메뉴를 순서대로 먼저, 숨긴 메뉴는 뒤에 */
export async function selectMenus(db: Pick<Db, 'select'>, shopId: string): Promise<MenuItem[]> {
  const rows = await db
    .select({
      id: menus.id,
      serviceType: menus.serviceType,
      name: menus.name,
      listPrice: menus.listPrice,
      durationMinutes: menus.durationMinutes,
      description: menus.description,
      designerName: menus.designerName,
      designerId: menus.designerId,
      extraOptions: menus.extraOptions,
      hidden: isNotNull(menus.hiddenAt).mapWith(Boolean),
    })
    .from(menus)
    .where(eq(menus.shopId, shopId))
    .orderBy(sql`${menus.hiddenAt} is not null`, asc(menus.sortOrder), asc(menus.createdAt));
  return rows;
}

/** 고른 디자이너가 그 샵의 보이는 디자이너가 아니어서(그사이 숨김, 다른 샵 디자이너) 저장하지 않았다. rows는 그 줄 번호(0부터) */
export type MenuDesignerMissing = { ok: false; code: 'DESIGNER_NOT_FOUND'; rows: number[] };

/** 메뉴 줄에 같이 저장하는 디자이너 이름과 디자이너. 둘 다 있거나 둘 다 null이다(DB check menus_designer_pair_check) */
type DesignerColumns = { designerName: string | null; designerId: string | null };

const NO_DESIGNER_COLUMNS: DesignerColumns = { designerName: null, designerId: null };

/** 메뉴 줄에 그대로 넣는 값. 디자이너는 resolveDesigners가 바꾼 이름·id를 따로 넣는다 */
function menuColumns(values: MenuValues) {
  const { serviceType, name, listPrice, durationMinutes, description, extraOptions } = values;
  return { serviceType, name, listPrice, durationMinutes, description, extraOptions };
}

/**
 * 메뉴에 고른 디자이너를 저장할 이름·id로 바꾼다(S-414, DESIGNER-11·13). 트랜잭션 안에서 부른다.
 * - 정하지 않음: 둘 다 null
 * - 목록에서 고른 디자이너: 그 샵의 보이는 디자이너만 받고 지금 이름을 같이 저장한다.
 *   메뉴를 고칠 때 지금 디자이너(keepId)를 그대로 두면 숨긴 디자이너여도 받는다(숨긴 메뉴의 값만 고쳐도 다시 보이지 않게)
 * 디자이너를 만들지는 않는다(설정 > 디자이너에서 먼저 만든다, #933). 받을 수 없는 디자이너가 하나라도 있으면 그 줄 번호를 돌려준다.
 * 샵 줄을 먼저 잠근다. 디자이너 숨기기도 샵 줄을 잠그므로, 확인한 디자이너가 저장 전에 숨겨지지 않는다
 */
async function resolveDesigners(
  db: Db,
  shopId: string,
  choices: readonly MenuDesignerChoice[],
  keepId: string | null = null,
): Promise<{ ok: true; columns: DesignerColumns[] } | MenuDesignerMissing> {
  const pickedIds = [
    ...new Set(choices.flatMap((choice) => (choice.kind === 'pick' ? [choice.id] : []))),
  ];
  if (pickedIds.length === 0) {
    return { ok: true, columns: choices.map(() => NO_DESIGNER_COLUMNS) };
  }
  await lockShopRow(db, shopId);

  const picked = new Map<string, string>();
  const rows = await db
    .select({ id: designers.id, name: designers.name, hiddenAt: designers.hiddenAt })
    .from(designers)
    .where(and(eq(designers.shopId, shopId), inArray(designers.id, pickedIds)))
    .for('share');
  for (const row of rows) {
    if (row.hiddenAt === null || row.id === keepId) picked.set(row.id, row.name);
  }
  const missing = choices.flatMap((choice, row) =>
    choice.kind === 'pick' && !picked.has(choice.id) ? [row] : [],
  );
  if (missing.length > 0) return { ok: false, code: 'DESIGNER_NOT_FOUND', rows: missing };

  const columns = choices.map((choice): DesignerColumns =>
    choice.kind === 'none'
      ? NO_DESIGNER_COLUMNS
      : { designerName: picked.get(choice.id) ?? null, designerId: choice.id },
  );
  return { ok: true, columns };
}

/**
 * 메뉴를 보이는 목록 맨 뒤에 더한다. 고른 디자이너는 이름·id를 같이 저장한다(resolveDesigners).
 * 확인한 디자이너가 저장 전에 숨겨지지 않게 트랜잭션 안에서 부른다(insertMenus·updateMenu도 같다)
 */
export async function insertMenu(
  db: Db,
  shopId: string,
  values: MenuValues,
): Promise<{ ok: true; id: string } | MenuDesignerMissing> {
  const added = await insertMenus(db, shopId, [values]);
  return added.ok ? { ok: true, id: added.ids[0] } : added;
}

/**
 * 메뉴 여러 개를 준 순서대로 보이는 목록 맨 뒤에 더한다(S-109 사진으로 등록).
 * 한 문장으로 넣어서 일부만 들어가는 일이 없다. 넣은 메뉴 id를 같은 순서로 돌려준다
 */
export async function insertMenus(
  db: Db,
  shopId: string,
  values: readonly MenuValues[],
): Promise<{ ok: true; ids: string[] } | MenuDesignerMissing> {
  if (values.length === 0) return { ok: true, ids: [] };
  const resolved = await resolveDesigners(
    db,
    shopId,
    values.map((value) => value.designer),
  );
  if (!resolved.ok) return resolved;
  const [last] = await db
    .select({ sortOrder: max(menus.sortOrder) })
    .from(menus)
    .where(eq(menus.shopId, shopId));
  const first = (last?.sortOrder ?? -1) + 1;
  const rows = await db
    .insert(menus)
    .values(
      values.map((value, index) => ({
        shopId,
        ...menuColumns(value),
        ...resolved.columns[index],
        sortOrder: first + index,
      })),
    )
    .returning({ id: menus.id, sortOrder: menus.sortOrder });
  return {
    ok: true,
    ids: rows.toSorted((a, b) => a.sortOrder - b.sortOrder).map((row) => row.id),
  };
}

/**
 * 메뉴를 고친다. 그 샵의 메뉴가 아니면 MENU_NOT_FOUND이다.
 * 같은 줄을 고치므로(update) 정가가 바뀌면 DB 트리거가 정가 변경 기록(menu_price_changes, A-113)을 남긴다.
 * 지웠다 새로 넣는 방식으로 바꾸면 기록이 빠진다.
 * 샵 줄을 먼저 잠근다. 매물을 올릴 때도 샵 줄 다음에 메뉴 줄을 잠가서 서로 기다리다 멈추지 않는다
 */
export async function updateMenu(
  db: Db,
  shopId: string,
  menuId: string,
  values: MenuValues,
): Promise<{ ok: true } | { ok: false; code: 'MENU_NOT_FOUND' } | MenuDesignerMissing> {
  await lockShopRow(db, shopId);
  const [current] = await db
    .select({ designerId: menus.designerId })
    .from(menus)
    .where(byShopAndId(shopId, menuId));
  if (!current) return { ok: false, code: 'MENU_NOT_FOUND' };
  const resolved = await resolveDesigners(db, shopId, [values.designer], current.designerId);
  if (!resolved.ok) return resolved;
  await db
    .update(menus)
    .set({ ...menuColumns(values), ...resolved.columns[0] })
    .where(byShopAndId(shopId, menuId));
  return { ok: true };
}

/**
 * 메뉴 수정 창의 저장: 창을 연 때의 값(opened)과 지금 값이 다르면 저장하지 않고 다른 사람이 바꿨다고 알린다(SLOT-19).
 * 샵 줄과 메뉴 줄을 잠근 뒤에 비교해서, 두 사람이 거의 동시에 저장해도 늦은 쪽이 먼저 저장한 값을 본다. 트랜잭션 안에서 부른다
 */
export async function editMenu(
  db: Db,
  shopId: string,
  menuId: string,
  values: MenuValues,
  opened: unknown,
): Promise<
  Awaited<ReturnType<typeof updateMenu>> | { ok: false; code: typeof EDITED_BY_OTHER.code }
> {
  await lockShopRow(db, shopId);
  const [current] = await db
    .select({
      serviceType: menus.serviceType,
      name: menus.name,
      listPrice: menus.listPrice,
      durationMinutes: menus.durationMinutes,
      description: menus.description,
      designerId: menus.designerId,
      extraOptions: menus.extraOptions,
    })
    .from(menus)
    .where(byShopAndId(shopId, menuId))
    .for('update');
  if (!current) return { ok: false, code: 'MENU_NOT_FOUND' };
  if (menuEditedByOther(openedMenu(current), opened, values)) {
    return { ok: false, code: EDITED_BY_OTHER.code };
  }
  return updateMenu(db, shopId, menuId, values);
}

/** 메뉴 한 개(숨김·다시 보이기 전 확인용). designerHidden은 그 메뉴의 디자이너를 숨겼는지. 그 샵의 메뉴가 아니면 null */
export async function selectMenu(
  db: Pick<Db, 'select'>,
  shopId: string,
  menuId: string,
): Promise<{ serviceType: string; hidden: boolean; designerHidden: boolean } | null> {
  const [row] = await db
    .select({
      serviceType: menus.serviceType,
      hidden: isNotNull(menus.hiddenAt).mapWith(Boolean),
      designerHidden: isNotNull(designers.hiddenAt).mapWith(Boolean),
    })
    .from(menus)
    .leftJoin(designers, eq(designers.id, menus.designerId))
    .where(byShopAndId(shopId, menuId));
  return row ?? null;
}

/**
 * 메뉴를 숨기거나 다시 보이게 한다(지우지 않는다). 다시 보이면 보이는 목록 맨 뒤로 간다.
 * 그 샵의 메뉴가 아니면 false
 */
export async function setMenuHidden(
  db: Pick<Db, 'select' | 'update'>,
  shopId: string,
  menuId: string,
  hidden: boolean,
  now: Date,
): Promise<boolean> {
  let sortOrder: number | undefined;
  if (!hidden) {
    const [last] = await db
      .select({ sortOrder: max(menus.sortOrder) })
      .from(menus)
      .where(and(eq(menus.shopId, shopId), isNull(menus.hiddenAt)));
    sortOrder = (last?.sortOrder ?? -1) + 1;
  }
  const rows = await db
    .update(menus)
    .set({ hiddenAt: hidden ? now : null, ...(sortOrder === undefined ? {} : { sortOrder }) })
    .where(byShopAndId(shopId, menuId))
    .returning({ id: menus.id });
  return rows.length > 0;
}

/**
 * 보이는 메뉴를 끌어 놓은 전체 순서(menuIds)대로 0부터 다시 매긴다(#358 2번).
 * menuIds가 지금 그 샵의 보이는 메뉴와 같은 것들이 아니면 바꾸지 않고 false
 * (다른 샵 메뉴·숨긴 메뉴가 섞임, 다른 창에서 메뉴를 더하거나 숨겨서 목록이 바뀜)
 */
export async function saveMenuOrder(
  db: Pick<Db, 'select' | 'update'>,
  shopId: string,
  menuIds: readonly string[],
): Promise<boolean> {
  const visible = await db
    .select({ id: menus.id })
    .from(menus)
    .where(and(eq(menus.shopId, shopId), isNull(menus.hiddenAt)))
    // 두 사람이 같이 저장하면 한 사람씩 차례로 고친다. 늘 같은 순서(id)로 잠가야 서로 기다리다 한쪽이 실패하지 않는다
    .orderBy(asc(menus.id))
    .for('update');
  const ordered = checkReorder(
    visible.map((menu) => menu.id),
    menuIds,
  );
  if (ordered === 'changed') return false;
  for (const [sortOrder, id] of ordered.entries()) {
    await db.update(menus).set({ sortOrder }).where(byShopAndId(shopId, id));
  }
  return true;
}
