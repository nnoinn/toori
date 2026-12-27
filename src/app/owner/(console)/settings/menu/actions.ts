'use server';

// 메뉴·가격표 서버 함수 (O3, S-106, 사진으로 등록 S-109). 화면(menu-manager.tsx, menu-photo-dialog.tsx)에서 부른다.
// 원장님과 매니저가 부른다(S-415). 승인 전에도 메뉴를 만들 수 있다(#23 D11). 지우기 대신 숨김만 있다(D12).

import { refresh } from 'next/cache';
import { isUuid } from '@/lib/uuid';

import { getDb } from '@/db';
import { getRequestNow } from '@/lib/request-time';
import { fail, ok, type Result, type ResultError } from '@/lib/result';
import { requireShopManager } from '@/server/auth';
import { DESIGNER_HIDE_ERRORS } from '@/server/designers/hide';
import { lockShopRow } from '@/server/slots/same-time';

import { type MenuFieldErrors, validateMenu } from './menu';
import { isServiceTypeOf, UPLOAD_ALLOWED_TYPES, type UploadContentType } from '@/server/policy';
import { EDITED_BY_OTHER } from '../../edited-by-other';
import { isIdList } from '../reorder';
import {
  MENU_PHOTO_ERRORS,
  MENU_PHOTO_LIMITS,
  type MenuRowErrors,
  menusToFixMessage,
  type ReadMenuItem,
  readMenuItemSchema,
  validateMenus,
} from './menu-photo';
import { getMenuPhotoReader } from './menu-photo-reader';
import {
  editMenu,
  insertMenu,
  insertMenus,
  saveMenuOrder,
  selectMenu,
  selectShopCategory,
  selectShopOwnerId,
  setMenuHidden as setMenuHiddenInDb,
} from './menu-store';

const MENU_NOT_FOUND = '메뉴를 찾을 수 없어요';
/** 고른 디자이너를 그사이 숨겼거나 그 샵의 디자이너가 아닐 때(DESIGNER-11). 고르는 칸 아래에 보인다 */
const MENU_DESIGNER_GONE = '고른 디자이너가 숨겨졌거나 없어요. 다른 디자이너를 골라 주세요';
const MENU_ORDER_CHANGED =
  '그사이 메뉴 목록이 바뀌어서 순서를 저장하지 못했어요. 지금 목록에서 다시 옮겨 주세요';

export type SaveMenuResponse =
  { ok: true } | { ok: false; error: ResultError & { fieldErrors?: MenuFieldErrors } };

/**
 * 메뉴를 더하거나(menuId 없음) 고친다. 고칠 때는 창을 연 때의 값(opened, openedMenu)을 같이 받아서,
 * 그사이 다른 사람이 고쳤으면 저장하지 않는다(SLOT-19)
 */
export async function saveMenu(
  shopId: string,
  menuId: string | null,
  input: unknown,
  opened?: unknown,
): Promise<SaveMenuResponse> {
  const auth = await requireShopManager(shopId);
  if (!auth.ok) return auth;
  if (menuId !== null && !isUuid(menuId)) return fail('MENU_NOT_FOUND', MENU_NOT_FOUND);

  const db = getDb();
  const category = await selectShopCategory(db, shopId);
  if (!category) return fail('SHOP_NOT_FOUND', '샵을 찾을 수 없어요');

  const checked = validateMenu(category, input);
  if (!checked.ok) {
    return {
      ok: false,
      error: {
        code: 'INVALID_INPUT',
        message: '입력한 내용을 다시 확인해 주세요',
        fieldErrors: checked.fieldErrors,
      },
    };
  }

  // 고른 디자이너를 확인하고 저장하는 동안 그 디자이너가 숨겨지지 않게 한 트랜잭션으로 한다(S-414)
  const saved = await db.transaction((tx) =>
    menuId === null
      ? insertMenu(tx, shopId, checked.data)
      : editMenu(tx, shopId, menuId, checked.data, opened),
  );
  if (!saved.ok) {
    if (saved.code === 'MENU_NOT_FOUND') return fail('MENU_NOT_FOUND', MENU_NOT_FOUND);
    if (saved.code === EDITED_BY_OTHER.code) return { ok: false, error: EDITED_BY_OTHER };
    return {
      ok: false,
      error: {
        code: saved.code,
        message: '입력한 내용을 다시 확인해 주세요',
        fieldErrors: { designer: MENU_DESIGNER_GONE },
      },
    };
  }
  refresh();
  return { ok: true };
}

const isPhotoType = (type: string): type is UploadContentType =>
  (UPLOAD_ALLOWED_TYPES as readonly string[]).includes(type);

/**
 * 메뉴판 사진 한 장(formData의 photo)에서 메뉴 줄을 읽는다(S-109).
 * 저장하지 않고 사진도 남기지 않는다. 원장님이 초안을 확인한 뒤 saveMenus로 저장한다
 */
export async function readMenuPhoto(
  shopId: string,
  formData: FormData,
): Promise<Result<ReadMenuItem[]>> {
  const auth = await requireShopManager(shopId);
  if (!auth.ok) return auth;
  const reader = getMenuPhotoReader();
  if (!reader) {
    return fail('MENU_PHOTO_UNAVAILABLE', MENU_PHOTO_ERRORS.unavailable);
  }

  const photo = formData instanceof FormData ? formData.get('photo') : null;
  if (
    !(photo instanceof Blob) ||
    !isPhotoType(photo.type) ||
    photo.size === 0 ||
    photo.size > MENU_PHOTO_LIMITS.maxBytes
  ) {
    return fail('INVALID_PHOTO', '사진을 다시 골라 주세요');
  }
  const db = getDb();
  const [category, ownerId] = await Promise.all([
    selectShopCategory(db, shopId),
    // AI 한도는 샵마다 하나다. 매니저가 읽어도 그 샵 원장님 것으로 세서, 매니저 수만큼 비용이 늘지 않는다
    selectShopOwnerId(db, shopId),
  ]);
  if (!category || !ownerId) return fail('SHOP_NOT_FOUND', '샵을 찾을 수 없어요');

  const read = await reader(
    { bytes: new Uint8Array(await photo.arrayBuffer()), mediaType: photo.type },
    category,
    ownerId,
  );
  if (!read.ok) return read;
  // 읽기 함수의 답도 그대로 믿지 않고 모양을 다시 본다. 한 장에서 저장 한도보다 많이 나오면 앞에서부터 자른다
  const items = readMenuItemSchema.array().safeParse(read.data.slice(0, MENU_PHOTO_LIMITS.rows));
  if (!items.success) return fail('MENU_PHOTO_UNREADABLE', MENU_PHOTO_ERRORS.unreadable);
  return ok(items.data);
}

export type SaveMenusResponse =
  | { ok: true; data: { count: number } }
  | { ok: false; error: ResultError & { rowErrors?: MenuRowErrors } };

/**
 * 사진으로 읽어 원장님이 고른 메뉴를 한꺼번에 더한다(S-109). 보이는 목록 맨 뒤에 준 순서대로 붙는다.
 * 하나라도 틀리면 아무것도 저장하지 않고 줄별 칸 오류를 돌려준다
 */
export async function saveMenus(shopId: string, inputs: unknown): Promise<SaveMenusResponse> {
  const auth = await requireShopManager(shopId);
  if (!auth.ok) return auth;

  const db = getDb();
  const category = await selectShopCategory(db, shopId);
  if (!category) return fail('SHOP_NOT_FOUND', '샵을 찾을 수 없어요');

  const checked = validateMenus(category, inputs);
  if (!checked.ok) {
    return {
      ok: false,
      error: { code: 'INVALID_INPUT', message: checked.message, rowErrors: checked.rowErrors },
    };
  }
  const saved = await db.transaction((tx) => insertMenus(tx, shopId, checked.data));
  if (!saved.ok) {
    const rowErrors: MenuRowErrors = checked.data.map((_, row) =>
      saved.rows.includes(row) ? { designer: MENU_DESIGNER_GONE } : null,
    );
    return {
      ok: false,
      error: {
        code: saved.code,
        message: menusToFixMessage(saved.rows.length),
        rowErrors,
      },
    };
  }
  refresh();
  return ok({ count: saved.ids.length });
}

/** 메뉴를 숨기거나 다시 보이게 한다. 지금 업종에 없는 서비스 종류와 숨긴 디자이너의 메뉴는 다시 보이게 할 수 없다 */
export async function setMenuHidden(
  shopId: string,
  menuId: string,
  hidden: boolean,
): Promise<Result<null>> {
  const auth = await requireShopManager(shopId);
  if (!auth.ok) return auth;
  if (!isUuid(menuId)) return fail('MENU_NOT_FOUND', MENU_NOT_FOUND);

  const now = await getRequestNow();
  // 샵 줄을 잠그고 확인한 뒤 저장해서, 그사이 디자이너를 숨기면 그 디자이너의 메뉴가 켜진 채 남지 않게 한다
  const saved = await getDb().transaction((tx) => setHidden(tx, { shopId, menuId, hidden, now }));
  if (saved.ok) refresh();
  return saved;
}

type Tx = Parameters<Parameters<ReturnType<typeof getDb>['transaction']>[0]>[0];

async function setHidden(
  tx: Tx,
  input: { shopId: string; menuId: string; hidden: boolean; now: Date },
): Promise<Result<null>> {
  const { shopId, menuId, hidden, now } = input;
  await lockShopRow(tx, shopId);
  const category = await selectShopCategory(tx, shopId);
  const menu = await selectMenu(tx, shopId, menuId);
  if (!category || !menu) return fail('MENU_NOT_FOUND', MENU_NOT_FOUND);
  // 숨긴 디자이너의 메뉴를 켜면 그만둔 디자이너의 매물을 다시 올릴 수 있다(S-414, DESIGNER-03)
  if (!hidden && menu.designerHidden) {
    return fail('DESIGNER_HIDDEN', DESIGNER_HIDE_ERRORS.MENU_OF_HIDDEN);
  }
  if (!hidden && !isServiceTypeOf(category, menu.serviceType)) {
    return fail(
      'SERVICE_TYPE_MISMATCH',
      '지금 업종에 없는 서비스 종류예요. 새 메뉴로 다시 등록해 주세요',
    );
  }

  await setMenuHiddenInDb(tx, shopId, menuId, hidden, now);
  return ok(null);
}

/**
 * 보이는 메뉴를 끌어 놓은 전체 순서(menuIds)로 저장한다(#358 2번).
 * 그사이 목록이 바뀌었으면 저장하지 않고 화면을 지금 목록으로 새로 그린다
 */
export async function reorderMenus(shopId: string, menuIds: unknown): Promise<Result<null>> {
  const auth = await requireShopManager(shopId);
  if (!auth.ok) return auth;
  if (!isIdList(menuIds)) return fail('MENU_ORDER_CHANGED', MENU_ORDER_CHANGED);

  // 순서를 0부터 다시 매기는 여러 줄을 한 트랜잭션으로 고친다(중간에 실패해도 순서가 반만 바뀌지 않는다)
  const saved = await getDb().transaction((tx) => saveMenuOrder(tx, shopId, menuIds));
  refresh();
  return saved ? ok(null) : fail('MENU_ORDER_CHANGED', MENU_ORDER_CHANGED);
}
