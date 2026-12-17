// 매장 설정 > 디자이너 DB 읽기·쓰기 (S-414). 서버에서만 부른다.
// 화면이 부르는 'use server' 함수(actions.ts)가 권한·입력·사진 경로를 확인한 뒤 이 함수들을 부른다.
// 지우기는 없다(숨기기만, 매물·예약 기록이 디자이너를 가리켜서). 숨기기·다시 보이게는 뒤따르는 PR에서 더한다.

import 'server-only';

import { and, asc, eq, isNotNull, isNull, max, type SQL, sql } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';

import { getDb } from '@/db';
import {
  designers,
  menus,
  slots,
  slotWindowBlocks,
  slotWindowMenus,
  slotWindows,
} from '@/db/schema';
import { violatedConstraint } from '@/lib/db-error';
import { fail, ok, type Result, type ResultError } from '@/lib/result';

import { checkReorder } from '../reorder';
import { DESIGNER_ERRORS, type DesignerPhotoChange, type DesignerValues } from './designers';

type Db = Pick<ReturnType<typeof getDb>, 'select' | 'insert' | 'update'>;

export type DesignerItem = {
  id: string;
  name: string;
  title: string | null;
  intro: string | null;
  /** 공개 버킷 shop-images 안 경로 */
  photoPath: string | null;
  hidden: boolean;
  /** 이 이름을 메뉴·매물·시간대 서비스·부분 마감이 쓰고 있어서 이름을 바꿀 수 없다(DESIGNER_ERRORS.NAME_LOCKED) */
  nameLocked: boolean;
};

/** 한 샵에서 보이는 디자이너끼리 이름이 겹칠 때 DB가 내는 제약 이름(0035) */
const NAME_UNIQUE = 'designers_shop_id_name_visible_unique';

/**
 * 그 샵의 메뉴·매물·시간대 서비스·부분 마감 중 하나라도 이 디자이너(이름 또는 디자이너 칸)를 쓰는지.
 * 이름을 바꾸면 판매 전 매물·시간대 서비스에 적힌 이름도 같이 바꿔야 해서(DESIGNER-04), 그 함수(연결 33 다음 PR)가 들어올 때까지
 * 쓰인 이름은 바꾸지 못하게 한다. 같은 시간 매물 묶음(S-110)은 디자이너로 판단해서(0039) 이름을 바꿔도 그대로다
 */
function designerInUse(
  shopId: AnyPgColumn,
  name: AnyPgColumn,
  designerId: AnyPgColumn,
): SQL<boolean> {
  const matches = (column: { name: AnyPgColumn; id: AnyPgColumn }) =>
    sql`(${column.name} = ${name} or ${column.id} = ${designerId})`;
  const used = sql`(
    exists (
      select 1 from ${menus}
      where ${menus.shopId} = ${shopId}
        and ${matches({ name: menus.designerName, id: menus.designerId })}
    )
    or exists (
      select 1 from ${slots}
      where ${slots.shopId} = ${shopId}
        and ${matches({ name: slots.designerName, id: slots.designerId })}
    )
    or exists (
      select 1 from ${slotWindowMenus}
      join ${slotWindows} on ${slotWindows.id} = ${slotWindowMenus.windowId}
      where ${slotWindows.shopId} = ${shopId}
        and ${matches({ name: slotWindowMenus.designerName, id: slotWindowMenus.designerId })}
    )
    or exists (
      select 1 from ${slotWindowBlocks}
      join ${slotWindows} on ${slotWindows.id} = ${slotWindowBlocks.windowId}
      where ${slotWindows.shopId} = ${shopId}
        and ${matches({ name: slotWindowBlocks.designerName, id: slotWindowBlocks.designerId })}
    )
  )`;
  // 한 번 더 감싼다. 표 하나만 읽는 select는 고른 값에 바로 쓴 열의 표 이름을 떼어 버려서
  // ("shop_id" = "shop_id"가 늘 참이 되고 "id"가 어느 표인지 모른다), 안쪽 조각으로 넣어 표 이름을 지킨다
  return sql<boolean>`${used}`;
}

/** 그 샵의 디자이너 목록. 보이는 디자이너를 정한 순서대로 먼저, 숨긴 디자이너는 뒤에 */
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
      nameLocked: designerInUse(designers.shopId, designers.name, designers.id).mapWith(Boolean),
    })
    .from(designers)
    .where(eq(designers.shopId, shopId))
    .orderBy(
      sql`${designers.hiddenAt} is not null`,
      asc(designers.sortOrder),
      asc(designers.createdAt),
    );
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
 * - 숨긴 디자이너는 고치지 않는다(다시 보이게 한 뒤 고친다. 다시 보이게는 뒤따르는 PR)
 * - 이름을 바꾸는데 그 이름을 메뉴·매물 등이 쓰고 있으면 NAME_LOCKED(designerInUse)
 * - 트랜잭션 안에서 부른다. 같은 디자이너를 두 창에서 동시에 고치면 디자이너 줄을 잠가 차례로 저장한다
 */
export async function updateDesigner(
  db: Db,
  shopId: string,
  designerId: string,
  values: DesignerValues,
  photo: DesignerPhotoChange,
): Promise<Result<{ replacedPhotoPath: string | null }>> {
  const [current] = await db
    .select({
      name: designers.name,
      photoPath: designers.photoPath,
      nameLocked: designerInUse(designers.shopId, designers.name, designers.id).mapWith(Boolean),
    })
    .from(designers)
    .where(
      and(eq(designers.shopId, shopId), eq(designers.id, designerId), isNull(designers.hiddenAt)),
    )
    .for('update');
  if (!current) return fail('DESIGNER_NOT_FOUND', DESIGNER_ERRORS.NOT_FOUND);
  if (values.name !== current.name && current.nameLocked) {
    return fail('NAME_LOCKED', DESIGNER_ERRORS.NAME_LOCKED);
  }

  const photoPath =
    photo.kind === 'keep' ? current.photoPath : photo.kind === 'set' ? photo.path : null;
  // 다른 보이는 디자이너와 이름이 겹치면 DB가 막아 오류가 난다(designerNameFailure)
  await db
    .update(designers)
    .set({ ...values, photoPath })
    .where(and(eq(designers.shopId, shopId), eq(designers.id, designerId)));
  const replaced = current.photoPath !== null && current.photoPath !== photoPath;
  return ok({ replacedPhotoPath: replaced ? current.photoPath : null });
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
