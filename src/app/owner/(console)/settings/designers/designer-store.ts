// 매장 설정 > 디자이너 DB 읽기·쓰기 (S-414). 서버에서만 부른다.
// 화면이 부르는 'use server' 함수(actions.ts)가 권한·입력·사진 경로를 확인한 뒤 이 함수들을 부른다.
// 지우기는 없다(숨기기만, 매물·예약 기록이 디자이너를 가리켜서). 숨기기·다시 보이게는 server/designers/hide-store.ts에 있다.

import 'server-only';

import { and, asc, eq, gt, inArray, isNotNull, isNull, max, sql } from 'drizzle-orm';

import { getDb } from '@/db';
import { designers, menus, owners, shops, slots, slotWindowMenus, slotWindows } from '@/db/schema';
import { violatedConstraint } from '@/lib/db-error';
import { fail, ok, type Result, type ResultError } from '@/lib/result';
import { lockShopRow } from '@/server/slots/same-time';

import { checkReorder } from '../reorder';
import {
  DESIGNER_ERRORS,
  type DesignerPhotoChange,
  type DesignerProfileValues,
  type DesignerValues,
} from './designers';

type Db = Pick<ReturnType<typeof getDb>, 'select' | 'insert' | 'update' | 'execute'>;

export type DesignerItem = {
  id: string;
  name: string;
  title: string | null;
  intro: string | null;
  /** 공개 버킷 shop-images 안 경로 */
  photoPath: string | null;
  hidden: boolean;
};

/** 한 샵에서 보이는 디자이너끼리 이름이 겹칠 때 DB가 내는 제약 이름(0035) */
const NAME_UNIQUE = 'designers_shop_id_name_visible_unique';

/** 그 샵의 디자이너 목록. 보이는 디자이너를 정한 순서대로 먼저, 숨긴 디자이너는 뒤에 */
/** 입점이 승인된 샵인지. 초대 링크는 승인 뒤에만 만든다(S-415, 서버 함수도 SHOP_NOT_APPROVED로 막는다) */
export async function selectShopApproved(db: Pick<Db, 'select'>, shopId: string): Promise<boolean> {
  const [row] = await db.select({ status: shops.status }).from(shops).where(eq(shops.id, shopId));
  return row?.status === 'approved';
}

export async function selectDesigners(
  db: Pick<Db, 'select'>,
  shopId: string,
): Promise<DesignerItem[]> {
  return db
    .select({
      id: designers.id,
      name: designers.name,
      title: designers.title,
      intro: designers.intro,
      photoPath: designers.photoPath,
      hidden: isNotNull(designers.hiddenAt).mapWith(Boolean),
    })
    .from(designers)
    .where(eq(designers.shopId, shopId))
    .orderBy(
      sql`${designers.hiddenAt} is not null`,
      asc(designers.sortOrder),
      asc(designers.createdAt),
    );
}

/** 원장님 계정 이름([원장님 프로필 만들기]의 처음 이름). 없으면 빈 문자열 */
export async function selectOwnerName(db: Pick<Db, 'select'>, ownerId: string): Promise<string> {
  const [row] = await db.select({ name: owners.name }).from(owners).where(eq(owners.id, ownerId));
  return row?.name ?? '';
}

/**
 * 디자이너를 보이는 목록 맨 뒤에 더한다. 사진(photoPath)은 화면이 먼저 올리고 서버가 경로를 확인한 것만 받는다.
 * 보이는 디자이너와 이름이 겹치면 DB가 막아 오류가 난다(designerNameFailure로 NAME_TAKEN으로 바꾼다)
 */
export async function insertDesigner(
  db: Pick<Db, 'select' | 'insert'>,
  shopId: string,
  values: DesignerValues,
  photoPath: string | null,
): Promise<string> {
  const [last] = await db
    .select({ sortOrder: max(designers.sortOrder) })
    .from(designers)
    .where(eq(designers.shopId, shopId));
  const [row] = await db
    .insert(designers)
    .values({ shopId, ...values, photoPath, sortOrder: (last?.sortOrder ?? -1) + 1 })
    .returning({ id: designers.id });
  return row.id;
}

/**
 * 저장하다 난 오류 처리. 보이는 디자이너끼리 이름이 겹치면(designers_shop_id_name_visible_unique) NAME_TAKEN으로 답하고,
 * 다른 오류는 그대로 다시 던진다. 트랜잭션 밖에서 잡는다(오류가 난 트랜잭션은 더 쓸 수 없어서)
 */
export function designerNameFailure(error: unknown): ResultError {
  if (violatedConstraint(error) === NAME_UNIQUE) {
    return { code: 'NAME_TAKEN', message: DESIGNER_ERRORS.NAME_TAKEN };
  }
  throw error;
}

/**
 * 디자이너 이름·직급·소개와 사진을 고친다. 바뀐 사진이 있으면 예전 사진 경로를 돌려준다(Storage에서 지우려고).
 * - 숨긴 디자이너는 고치지 않는다(다시 보이게 한 뒤 고친다)
 * - 이름을 바꾸면 메뉴와 판매 전 매물·시간대 서비스에 적힌 이름도 같이 바꾼다(renameDesignerCopies, DESIGNER-04)
 * - 트랜잭션 안에서 부른다. 샵 줄을 먼저 잠가서, 메뉴 저장·홀딩·결제 확정·부분 마감과 차례로 돈다(모두 샵 줄을 먼저 잠근다).
 *   같은 디자이너를 두 창에서 동시에 고쳐도 차례로 저장된다
 */
export async function updateDesigner(
  db: Db,
  shopId: string,
  designerId: string,
  values: DesignerValues,
  photo: DesignerPhotoChange,
  now: Date,
): Promise<Result<{ replacedPhotoPath: string | null }>> {
  await lockShopRow(db, shopId);
  const [current] = await db
    .select({ name: designers.name, photoPath: designers.photoPath })
    .from(designers)
    .where(
      and(eq(designers.shopId, shopId), eq(designers.id, designerId), isNull(designers.hiddenAt)),
    )
    .for('update');
  if (!current) return fail('DESIGNER_NOT_FOUND', DESIGNER_ERRORS.NOT_FOUND);

  const photoPath =
    photo.kind === 'keep' ? current.photoPath : photo.kind === 'set' ? photo.path : null;
  // 다른 보이는 디자이너와 이름이 겹치면 DB가 막아 오류가 난다(designerNameFailure)
  await db
    .update(designers)
    .set({ ...values, photoPath })
    .where(and(eq(designers.shopId, shopId), eq(designers.id, designerId)));
  if (values.name !== current.name) {
    await renameDesignerCopies(db, shopId, { id: designerId, name: values.name }, now);
  }
  const replaced = current.photoPath !== null && current.photoPath !== photoPath;
  return ok({ replacedPhotoPath: replaced ? current.photoPath : null });
}

/** 디자이너 본인이 보는 자기 프로필(S-415). 숨긴 디자이너나 다른 샵 디자이너면 null */
export async function selectDesignerProfile(
  db: Pick<Db, 'select'>,
  shopId: string,
  designerId: string,
): Promise<Omit<DesignerItem, 'hidden'> | null> {
  const [row] = await db
    .select({
      id: designers.id,
      name: designers.name,
      title: designers.title,
      intro: designers.intro,
      photoPath: designers.photoPath,
    })
    .from(designers)
    .where(
      and(eq(designers.shopId, shopId), eq(designers.id, designerId), isNull(designers.hiddenAt)),
    );
  return row ?? null;
}

/**
 * 디자이너 본인이 자기 사진·직급·소개만 고친다(S-415 권한 표, DESIGNER-08). 이름·순서는 건드리지 않아서
 * 메뉴·매물에 복사한 이름도 그대로고 샵 줄을 잠그지 않는다. 숨긴 디자이너나 다른 샵 디자이너면 DESIGNER_NOT_FOUND.
 * 새 사진 경로는 부르는 쪽이 그 디자이너 폴더 것인지 먼저 확인한다(assertDesignerPhotoPath).
 * 바뀌어 더 쓰지 않는 예전 사진 경로를 돌려준다(부르는 쪽이 지운다)
 */
export async function updateDesignerProfile(
  db: Pick<Db, 'select' | 'update'>,
  shopId: string,
  designerId: string,
  values: DesignerProfileValues,
  photo: DesignerPhotoChange,
): Promise<Result<{ replacedPhotoPath: string | null }>> {
  const visible = and(
    eq(designers.shopId, shopId),
    eq(designers.id, designerId),
    isNull(designers.hiddenAt),
  );
  const [current] = await db
    .select({ photoPath: designers.photoPath })
    .from(designers)
    .where(visible)
    .for('update');
  if (!current) return fail('DESIGNER_NOT_FOUND', DESIGNER_ERRORS.NOT_FOUND);
  const photoPath =
    photo.kind === 'keep' ? current.photoPath : photo.kind === 'set' ? photo.path : null;
  const updated = await db
    .update(designers)
    .set({ title: values.title, intro: values.intro, photoPath })
    .where(visible)
    .returning({ id: designers.id });
  if (updated.length === 0) return fail('DESIGNER_NOT_FOUND', DESIGNER_ERRORS.NOT_FOUND);
  const replaced = current.photoPath !== null && current.photoPath !== photoPath;
  return ok({ replacedPhotoPath: replaced ? current.photoPath : null });
}

/**
 * 이 디자이너의 이름을 복사해 둔 곳 가운데 앞으로 손님에게 보일 것만 새 이름으로 바꾼다(DESIGNER-04).
 * - 메뉴(숨긴 메뉴 포함)
 * - 시작 전 판매 전 매물(게시예정·게시중. 손님이 결제 중인 칸 포함)
 * - 끝나지 않은 게시예정·게시중 시간대의 서비스
 * 예약된 매물, 지난·마감·취소된 매물, 부분 마감 기록은 그때 이름 그대로 둔다. 같은 시간 예약으로 마감된 매물은
 * 다시 열 때 지금 이름으로 바꾼다(reopenSameTimeSlots). 디자이너(designer_id)는 그대로라 같은 시간 묶음은 바뀌지 않는다
 */
async function renameDesignerCopies(
  db: Pick<Db, 'select' | 'update'>,
  shopId: string,
  designer: { id: string; name: string },
  now: Date,
): Promise<void> {
  const designerName = designer.name;
  await db
    .update(menus)
    .set({ designerName })
    .where(and(eq(menus.shopId, shopId), eq(menus.designerId, designer.id)));
  await db
    .update(slots)
    .set({ designerName })
    .where(
      and(
        eq(slots.shopId, shopId),
        eq(slots.designerId, designer.id),
        inArray(slots.status, ['scheduled', 'published']),
        gt(slots.startAt, now),
      ),
    );
  const openWindows = db
    .select({ id: slotWindows.id })
    .from(slotWindows)
    .where(
      and(
        eq(slotWindows.shopId, shopId),
        inArray(slotWindows.status, ['scheduled', 'published']),
        gt(slotWindows.endAt, now),
      ),
    );
  await db
    .update(slotWindowMenus)
    .set({ designerName })
    .where(
      and(
        eq(slotWindowMenus.designerId, designer.id),
        inArray(slotWindowMenus.windowId, openWindows),
      ),
    );
}

/**
 * 보이는 디자이너를 끌어 놓은 전체 순서(designerIds)로 저장한다. 손님 화면도 이 순서다.
 * 그사이 목록이 바뀌었으면(다른 창에서 더함 등) 저장하지 않고 false. 트랜잭션 안에서 부른다(메뉴 순서와 같게)
 */
export async function saveDesignerOrder(
  db: Pick<Db, 'select' | 'update'>,
  shopId: string,
  designerIds: readonly string[],
): Promise<boolean> {
  const visible = await db
    .select({ id: designers.id })
    .from(designers)
    .where(and(eq(designers.shopId, shopId), isNull(designers.hiddenAt)));
  const ordered = checkReorder(
    visible.map((designer) => designer.id),
    designerIds,
  );
  if (ordered === 'changed') return false;
  for (const [sortOrder, id] of ordered.entries()) {
    await db
      .update(designers)
      .set({ sortOrder })
      .where(and(eq(designers.shopId, shopId), eq(designers.id, id)));
  }
  return true;
}
