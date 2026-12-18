// 메뉴·가격표 읽기·저장 (DB, O3, S-106). 이 화면에서만 쓰는 서버 코드라 화면 폴더에 둔다.
// 화면이 부르는 'use server' 함수(actions.ts)가 권한·입력을 확인한 뒤 이 함수들을 부른다.
// db를 받아서 테스트(withRollback)에서도 같은 코드를 쓴다. 모든 함수는 shopId로 그 샵의 메뉴만 다룬다.
// 메뉴를 고치거나 숨겨도 매물은 등록 당시 값을 복사해 두었으므로 그대로다(#23 D12).

import 'server-only';

import { and, asc, eq, isNotNull, isNull, max, sql } from 'drizzle-orm';

import { getDb } from '@/db';
import { designers, menus, shops } from '@/db/schema';
import { ensureDesignersByName } from '@/server/designers/by-name';
import type { ExtraOption, ShopCategory } from '@/server/policy';
import { lockShopRow } from '@/server/slots/same-time';

import { checkReorder } from '../reorder';
import type { MenuValues } from './menu';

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

/**
 * 메뉴를 보이는 목록 맨 뒤에 더한다. 적은 디자이너 이름은 디자이너 목록과 이어 designer_id를 같이 저장한다(연결 33).
 * 디자이너를 만들 수 있어서 트랜잭션 안에서 부른다(insertMenus·updateMenu도 같다)
 */
export async function insertMenu(db: Db, shopId: string, values: MenuValues): Promise<string> {
  const designerIds = await ensureDesignersByName(db, shopId, [values.designerName]);
  const [last] = await db
    .select({ sortOrder: max(menus.sortOrder) })
    .from(menus)
    .where(eq(menus.shopId, shopId));
  const [row] = await db
    .insert(menus)
    .values({
      shopId,
      ...values,
      designerId: designerIdOf(designerIds, values.designerName),
      sortOrder: (last?.sortOrder ?? -1) + 1,
    })
    .returning({ id: menus.id });
  return row.id;
}

/**
 * 메뉴 여러 개를 준 순서대로 보이는 목록 맨 뒤에 더한다(S-109 사진으로 등록).
 * 한 문장으로 넣어서 일부만 들어가는 일이 없다. 넣은 메뉴 id를 같은 순서로 돌려준다
 */
export async function insertMenus(
  db: Db,
  shopId: string,
  values: readonly MenuValues[],
): Promise<string[]> {
  if (values.length === 0) return [];
  const designerIds = await ensureDesignersByName(
    db,
    shopId,
    values.map((value) => value.designerName),
  );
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
        ...value,
        designerId: designerIdOf(designerIds, value.designerName),
        sortOrder: first + index,
      })),
    )
    .returning({ id: menus.id, sortOrder: menus.sortOrder });
  return rows.toSorted((a, b) => a.sortOrder - b.sortOrder).map((row) => row.id);
}

/**
 * 메뉴를 고친다. 그 샵의 메뉴가 아니면 false.
 * 같은 줄을 고치므로(update) 정가가 바뀌면 DB 트리거가 정가 변경 기록(menu_price_changes, A-113)을 남긴다.
 * 지웠다 새로 넣는 방식으로 바꾸면 기록이 빠진다.
 */
export async function updateMenu(
  db: Db,
  shopId: string,
  menuId: string,
  values: MenuValues,
): Promise<boolean> {
  const designer = await designerForUpdate(db, shopId, menuId, values.designerName);
  if (!designer) return false;
  const rows = await db
    .update(menus)
    .set({ ...values, designerId: designer.id })
    .where(byShopAndId(shopId, menuId))
    .returning({ id: menus.id });
  return rows.length > 0;
}

/** 이름이 비었으면 null('정하지 않음') */
function designerIdOf(ids: ReadonlyMap<string, string>, name: string | null): string | null {
  return name === null ? null : (ids.get(name) ?? null);
}

/**
 * 고친 메뉴에 저장할 디자이너. 이름이 그대로면 지금 디자이너를 쓴다(숨긴 메뉴의 값만 고쳐도 숨긴 디자이너가 다시 보이지 않게).
 * 그 샵의 메뉴가 아니면 null이고 디자이너도 만들지 않는다.
 * 샵 줄을 먼저 잠근다. 매물을 올릴 때도 샵 줄 다음에 메뉴 줄을 잠가서 서로 기다리다 멈추지 않는다
 */
async function designerForUpdate(
  db: Db,
  shopId: string,
  menuId: string,
  name: string | null,
): Promise<{ id: string | null } | null> {
  await lockShopRow(db, shopId);
  const [current] = await db
    .select({ name: menus.designerName, id: menus.designerId })
    .from(menus)
    .where(byShopAndId(shopId, menuId));
  if (!current) return null;
  if (name !== null && current.name === name && current.id !== null) return { id: current.id };
  return { id: designerIdOf(await ensureDesignersByName(db, shopId, [name]), name) };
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
    .where(and(eq(menus.shopId, shopId), isNull(menus.hiddenAt)));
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
