'use server';

// 매장 설정 > 디자이너 서버 함수 (S-414, 연결 33). 화면(designer-manager.tsx)에서 부른다.
// 사진은 화면이 샵 사진 업로드 주소(createShopImageUploadUrl)로 그 샵 폴더에 직접 올린 뒤, 저장할 때 경로를 넘긴다.
// 숨기기(미리보기 포함)와 다시 보이게는 원장님·매니저가 부른다(S-415). 계정이 연결된 디자이너 숨기기는 원장님만이다. 더하기·고치기·순서는 아직 원장님만 부르고,
// 매니저는 이 화면을 매니저에게 열 때 같이 더한다.
// 디자이너 더하기 흐름(메뉴 가져오기·'정하지 않음' 메뉴 옮기기, 12/20)은 원장님·매니저가 부른다(requireShopManager).

import { refresh } from 'next/cache';

import { getDb } from '@/db';
import { getRequestNow } from '@/lib/request-time';
import { fail, ok, type Result, type ResultError } from '@/lib/result';
import { isUuid } from '@/lib/uuid';
import { requireShopManager, requireShopOwner } from '@/server/auth';
import {
  DESIGNER_HIDE_ERRORS,
  type DesignerHideCounts,
  isHideListings,
} from '@/server/designers/hide';
import {
  hideDesignerInDb,
  previewHideInDb,
  showDesignerFailure,
  showDesignerInDb,
} from '@/server/designers/hide-store';
import { removeDesignerPhotos } from '@/server/designers/photos';
import { checkManagerCanHide, endDesignerMemberInDb } from '@/server/members/end-store';
import { notifyMemberRemoved } from '@/server/notifications/alerts';
import { lockShopRow } from '@/server/slots/same-time';
import { assertShopImagePath } from '@/server/storage';

import { type MenuFieldErrors } from '../menu/menu';
import { selectShopCategory } from '../menu/menu-store';
import { isIdList } from '../reorder';
import { ADD_FLOW_ERRORS, parseMenuImport, parseMenuMoves } from './add-flow';
import { importMenusInDb, moveUnassignedMenusInDb } from './add-flow-store';
import {
  designerNameFailure,
  insertDesigner,
  saveDesignerOrder,
  updateDesigner,
} from './designer-store';
import {
  DESIGNER_ERRORS,
  type DesignerFieldErrors,
  parsePhotoChange,
  validateDesigner,
} from './designers';

export type SaveDesignerResponse =
  | { ok: true; designerId: string }
  | { ok: false; error: ResultError & { fieldErrors?: DesignerFieldErrors } };

/**
 * 디자이너를 더하거나(designerId 없음) 고친다.
 * - input: 이름·직급·소개(validateDesigner). 이름을 바꾸면 메뉴와 판매 전 매물의 이름도 같이 바뀐다
 * - photo: 사진 바꾸기. 새 사진이면 그 샵 폴더 경로인지 다시 보고, 동의 확인(동의 문구 9-3)이 없으면 저장하지 않는다
 * 저장하지 못하면 새로 올린 사진은 Storage에서 지우고, 사진을 바꾸거나 뺐으면 예전 사진을 지운다
 */
export async function saveDesigner(
  shopId: string,
  designerId: string | null,
  input: unknown,
  photo: unknown,
): Promise<SaveDesignerResponse> {
  const change = parsePhotoChange(photo);
  const uploaded = change?.kind === 'set' ? change.path : null;
  // 내 샵 폴더 경로로 확인한 새 사진. 저장하지 못하면 이것만 지운다(확인하지 못한 경로는 남의 사진일 수 있어서 건드리지 않는다)
  let verifiedUpload: string | null = null;
  const result = await save();
  if (!result.ok && verifiedUpload) await removeDesignerPhotos([verifiedUpload]);
  return result;

  async function save(): Promise<SaveDesignerResponse> {
    const auth = await requireShopOwner(shopId);
    if (!auth.ok) return auth;
    if (designerId !== null && !isUuid(designerId)) {
      return failSave('DESIGNER_NOT_FOUND', DESIGNER_ERRORS.NOT_FOUND);
    }
    if (!change) return failSave('INVALID_INPUT', '사진을 다시 골라 주세요');
    if (change.kind === 'set') {
      // 다른 샵 폴더나 서버가 만들지 않은 경로를 내 디자이너 사진으로 저장하지 못하게 한다
      const path = await assertShopImagePath(shopId, change.path);
      if (!path.ok) return path;
      verifiedUpload = change.path;
      if (!change.consent) return failSave('PHOTO_CONSENT', DESIGNER_ERRORS.PHOTO_CONSENT);
    }
    if (designerId === null && change.kind === 'remove') {
      return failSave('INVALID_INPUT', '사진을 다시 골라 주세요');
    }

    const checked = validateDesigner(input);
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

    const db = getDb();
    if (designerId === null) {
      let created: string;
      try {
        created = await insertDesigner(db, shopId, checked.data, uploaded);
      } catch (error) {
        return nameError(designerNameFailure(error));
      }
      refresh();
      // 새 디자이너 id로 더하기 흐름(메뉴 가져오기·초대·매물 올리기)을 이어 간다
      return { ok: true, designerId: created };
    }
    const now = await getRequestNow();
    let updated: Awaited<ReturnType<typeof updateDesigner>>;
    try {
      updated = await db.transaction((tx) =>
        updateDesigner(tx, shopId, designerId, checked.data, change, now),
      );
    } catch (error) {
      return nameError(designerNameFailure(error));
    }
    if (!updated.ok) return updated;
    if (updated.data.replacedPhotoPath)
      await removeDesignerPhotos([updated.data.replacedPhotoPath]);
    refresh();
    return { ok: true, designerId };
  }
}

/** 저장하지 못한 답(SaveDesignerResponse 모양) */
function failSave(code: string, message: string): SaveDesignerResponse {
  return { ok: false, error: { code, message } };
}

/** 이름이 겹쳐서 막힌 것은 이름 칸 아래에 보여준다 */
function nameError(error: ResultError): SaveDesignerResponse {
  return { ok: false, error: { ...error, fieldErrors: { name: error.message } } };
}

/**
 * 보이는 디자이너를 끌어 놓은 전체 순서(designerIds)로 저장한다. 손님 화면도 이 순서다.
 * 그사이 목록이 바뀌었으면 저장하지 않고 화면을 지금 목록으로 새로 그린다
 */
export async function reorderDesigners(
  shopId: string,
  designerIds: unknown,
): Promise<Result<null>> {
  const auth = await requireShopOwner(shopId);
  if (!auth.ok) return auth;
  if (!isIdList(designerIds)) return fail('DESIGNER_ORDER_CHANGED', DESIGNER_ERRORS.ORDER_CHANGED);
  // 순서를 0부터 다시 매기는 여러 줄을 한 트랜잭션으로 고친다. 중간에 실패해도 순서가 반만 바뀌지 않는다
  const saved = await getDb().transaction((tx) => saveDesignerOrder(tx, shopId, designerIds));
  refresh();
  return saved ? ok(null) : fail('DESIGNER_ORDER_CHANGED', DESIGNER_ERRORS.ORDER_CHANGED);
}

/**
 * 숨기기 전에 보여 줄 수(같이 숨길 메뉴, [모두 마감]이면 마감할 매물·시간대, 남는 것). 아무것도 바꾸지 않는다.
 * 판매 전 매물이 있으면(hasUnsoldListings) [모두 마감]·[그대로 두기] 중 고르는 창을 보여 준다
 * 매니저가 계정이 연결된 디자이너를 고르면 OWNER_ONLY라서 창에서 숨기기까지 가지 않는다
 */
export async function previewHideDesigner(
  shopId: string,
  designerId: string,
): Promise<Result<DesignerHideCounts>> {
  const auth = await requireShopManager(shopId);
  if (!auth.ok) return auth;
  if (!isUuid(designerId)) return fail('DESIGNER_NOT_FOUND', DESIGNER_HIDE_ERRORS.NOT_FOUND);
  const db = getDb();
  if (auth.data.role !== 'owner') {
    const allowed = await checkManagerCanHide(db, { shopId, designerId });
    if (!allowed.ok) return allowed;
  }
  return previewHideInDb(db, { shopId, designerId }, await getRequestNow());
}

/**
 * 디자이너를 숨긴다(지우지 않는다). 그 디자이너의 메뉴도 같이 숨기고 사진 파일을 지운다.
 * 계정이 연결된 디자이너면 그 연결도 끝나고 그 사람에게 알림이 간다(S-415 내보내기와 같다). 화면은 listShopMembers로 미리 알 수 있다.
 * 그래서 계정이 연결된 디자이너는 원장님만 숨긴다. 매니저가 부르면 아무것도 바꾸지 않고 OWNER_ONLY(12/20, #912).
 * listings: 판매 전 매물을 모두 마감('close')할지 그대로 둘지('keep'). 판매 전 매물이 없어도 'close'로 부른다.
 * 실제로 숨기고 마감한 수를 돌려준다(미리보기와 다를 수 있다: 그사이 손님이 결제를 시작한 매물은 남긴다)
 */
export async function hideDesigner(
  shopId: string,
  designerId: string,
  listings: unknown,
): Promise<Result<DesignerHideCounts>> {
  const auth = await requireShopManager(shopId);
  if (!auth.ok) return auth;
  if (!isUuid(designerId)) return fail('DESIGNER_NOT_FOUND', DESIGNER_HIDE_ERRORS.NOT_FOUND);
  if (!isHideListings(listings)) {
    return fail('INVALID_INPUT', DESIGNER_HIDE_ERRORS.INVALID_LISTINGS);
  }
  const { userId, ownerId, role } = auth.data;
  const db = getDb();
  const now = await getRequestNow();
  const { hidden, endedMemberId } = await db.transaction(async (tx) => {
    if (role !== 'owner') {
      // 확인한 뒤 초대를 받아 연결되지 않게 샵 줄부터 잠근다(초대 받기도 같은 줄을 잠근다)
      await lockShopRow(tx, shopId);
      const allowed = await checkManagerCanHide(tx, { shopId, designerId });
      if (!allowed.ok) return { hidden: allowed, endedMemberId: null };
    }
    const hidden = await hideDesignerInDb(tx, {
      shopId,
      designerId,
      listings,
      hiddenBy: userId,
      now,
    });
    const endedMemberId = hidden.ok
      ? await endDesignerMemberInDb(tx, { shopId, designerId, endedBy: ownerId, now })
      : null;
    return { hidden, endedMemberId };
  });
  if (!hidden.ok) return hidden;
  if (endedMemberId) notifyMemberRemoved(db, endedMemberId);
  const { photoPath, ...counts } = hidden.data;
  if (photoPath) await removeDesignerPhotos([photoPath]);
  refresh();
  return ok(counts);
}

/** 숨긴 디자이너를 보이는 목록 맨 뒤로 다시 보이게 한다. 메뉴는 숨긴 채 두고 원장님이 메뉴에서 하나씩 켠다 */
export async function showDesigner(shopId: string, designerId: string): Promise<Result<null>> {
  const auth = await requireShopManager(shopId);
  if (!auth.ok) return auth;
  if (!isUuid(designerId)) return fail('DESIGNER_NOT_FOUND', DESIGNER_HIDE_ERRORS.NOT_FOUND);
  let shown: Result<null>;
  try {
    shown = await getDb().transaction((tx) => showDesignerInDb(tx, { shopId, designerId }));
  } catch (error) {
    return { ok: false, error: showDesignerFailure(error) };
  }
  if (shown.ok) refresh();
  return shown;
}

export type ImportMenusResponse =
  | { ok: true; data: { count: number } }
  | { ok: false; error: ResultError & { rows?: (MenuFieldErrors | null)[] } };

/**
 * 디자이너 더하기 흐름의 [기존 메뉴에서 가져오기](S-414). 이 샵의 보이는 메뉴를 골라 이 디자이너의 새 메뉴로 복사한다.
 * 원래 메뉴는 그대로이고, 정가·소요 시간은 고친 값으로 저장한다. 고친 값이 메뉴 규칙에 맞지 않으면 그 줄 오류로 돌려준다
 */
export async function importMenusToDesigner(
  shopId: string,
  designerId: string,
  input: unknown,
): Promise<ImportMenusResponse> {
  const auth = await requireShopManager(shopId);
  if (!auth.ok) return auth;
  if (!isUuid(designerId)) return fail('DESIGNER_NOT_FOUND', DESIGNER_ERRORS.NOT_FOUND);
  const items = parseMenuImport(input);
  if (!items) return fail('INVALID_INPUT', ADD_FLOW_ERRORS.NONE_PICKED);

  const db = getDb();
  const category = await selectShopCategory(db, shopId);
  if (!category) return fail('SHOP_NOT_FOUND', '샵을 찾을 수 없어요');
  const saved = await db.transaction((tx) =>
    importMenusInDb(tx, shopId, category, designerId, items),
  );
  if (!saved.ok) {
    if (saved.code === 'INVALID_INPUT') {
      return {
        ok: false,
        error: { code: saved.code, message: ADD_FLOW_ERRORS.INVALID_INPUT, rows: saved.rows },
      };
    }
    if (saved.code === 'DESIGNER_NOT_FOUND') return fail(saved.code, DESIGNER_ERRORS.NOT_FOUND);
    return fail(saved.code, ADD_FLOW_ERRORS.MENU_CHANGED);
  }
  refresh();
  return ok({ count: saved.ids.length });
}

/**
 * 첫 디자이너를 더할 때 '정하지 않음' 메뉴 묻기(S-414). 고른 메뉴를 고른 디자이너(이 디자이너 또는 원장님 프로필)에게 옮긴다.
 * 메뉴의 디자이너만 바뀌고 이미 올린 매물은 그대로다
 */
export async function moveUnassignedMenus(
  shopId: string,
  input: unknown,
): Promise<Result<{ count: number }>> {
  const auth = await requireShopManager(shopId);
  if (!auth.ok) return auth;
  const moves = parseMenuMoves(input);
  if (!moves) return fail('INVALID_INPUT', ADD_FLOW_ERRORS.INVALID_INPUT);

  const moved = await getDb().transaction((tx) => moveUnassignedMenusInDb(tx, shopId, moves));
  if (!moved.ok) {
    return moved.code === 'DESIGNER_NOT_FOUND'
      ? fail(moved.code, DESIGNER_ERRORS.NOT_FOUND)
      : fail(moved.code, ADD_FLOW_ERRORS.MENU_CHANGED);
  }
  refresh();
  return ok({ count: moved.count });
}
