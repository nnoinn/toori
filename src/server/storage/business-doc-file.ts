// 사업자등록증 파일 내려받기·바꾸기·지우기 (입점 심사 A-101·A-115). 서버에서만 부른다.
// 비공개 버킷 business-docs를 관리자 연결로 다룬다. 부르는 쪽(심사 흐름)이 DB에 저장된 경로만 넘기고, 화면에서는 부르지 않는다.

import 'server-only';

import { and, eq, notLike, sql } from 'drizzle-orm';

import type { getDb } from '@/db';
import { shops } from '@/db/schema';
import type { AiFile } from '@/server/ai/read-files';
import { clearDocWait } from '@/server/shops/business-doc-wait-store';
import { createSupabaseAdminClient } from '@/server/supabase/admin';

import {
  businessDocContentType,
  DELETED_DOC_PREFIX,
  deletedDocOriginalPath,
  siblingBusinessDocPath,
  STORAGE_BUCKETS,
} from './paths';

const businessDocs = () => createSupabaseAdminClient().storage.from(STORAGE_BUCKETS.businessDocs);

/** 등록증 파일을 받아 AI에게 넘길 모양으로. 형식을 모르거나, 파일이 없거나, 받지 못하면 null */
export async function downloadBusinessDoc(path: string): Promise<AiFile | null> {
  const mediaType = businessDocContentType(path);
  if (!mediaType) return null;
  const { data, error } = await businessDocs().download(path);
  if (error || !data) return null;
  return { bytes: new Uint8Array(await data.arrayBuffer()), mediaType };
}

/** 파일 올리기·지우기. 성공했는지만 돌려준다. 테스트는 가짜를 넘긴다 */
export type BusinessDocStorage = {
  upload: (path: string, file: AiFile) => Promise<boolean>;
  remove: (path: string) => Promise<boolean>;
};

/** 파일 하나를 지운다. 실패해도 던지지 않고 false를 돌려준다 */
async function removeFile(path: string): Promise<boolean> {
  try {
    const { error } = await businessDocs().remove([path]);
    if (error) console.error('[business-docs] 등록증 지우기 실패:', error.message);
    return !error;
  } catch (error) {
    console.error(
      '[business-docs] 등록증 지우기 실패:',
      error instanceof Error ? error.name : 'unknown',
    );
    return false;
  }
}

export const supabaseStorage: BusinessDocStorage = {
  async upload(path, file) {
    const { error } = await businessDocs().upload(path, file.bytes, {
      contentType: file.mediaType,
    });
    if (error) console.error('[business-docs] 등록증 올리기 실패:', error.message);
    return !error;
  },
  remove: removeFile,
};

type DbWriter = Pick<ReturnType<typeof getDb>, 'update' | 'delete'>;

/**
 * 샵의 등록증을 '지움'으로 표시하고, 지울 파일의 경로를 돌려준다. 이미 지웠거나 등록증이 없으면 null.
 * path를 주면 지금 경로가 그것일 때만 표시한다(그 사이 다른 등록증으로 바뀌었으면 null).
 * 지울 파일을 기다리는 '가리기 대기' 줄이 있으면 같이 지운다(남겨 두면 매일 하는 정리가 쓰는 파일로 보고 남긴다, #907).
 * 표시를 저장한 뒤에(트랜잭션이 끝난 뒤) removeBusinessDocFile로 파일을 지운다
 */
export async function markBusinessDocDeleted(
  db: DbWriter,
  shopId: string,
  path?: string,
): Promise<string | null> {
  const [marked] = await db
    .update(shops)
    .set({ businessDocPath: sql`${DELETED_DOC_PREFIX} || ${shops.businessDocPath}` })
    .where(
      and(
        eq(shops.id, shopId),
        notLike(shops.businessDocPath, `${DELETED_DOC_PREFIX}%`),
        path === undefined ? undefined : eq(shops.businessDocPath, path),
      ),
    )
    .returning({ path: shops.businessDocPath });
  const original = marked?.path ? deletedDocOriginalPath(marked.path) : null;
  const removing = path ?? original;
  if (removing) await clearDocWait(db, { shopId, path: removing });
  return original;
}

/**
 * 등록증 파일을 지운다. 되돌릴 수 없다. 실패해도 던지지 않는다.
 * '지움'으로 표시된 샵의 파일이 남아 있으면 매일 하는 정리(business-doc-cleanup.ts)가 다음 정리 때 바로 다시 지운다
 */
export async function removeBusinessDocFile(path: string): Promise<void> {
  await removeFile(path);
}

/**
 * 등록증 파일을 지우고 샵에는 '지움'으로 표시한다. 그 사이 다른 등록증으로 바뀌었으면 새 등록증은 건드리지 않고 이 파일만 지운다.
 * 파일을 지우지 못하면 매일 하는 정리(business-doc-cleanup.ts)가 다음 날 바로 다시 지운다
 */
export async function deleteBusinessDoc(
  db: DbWriter,
  input: { shopId: string; path: string },
  storage: BusinessDocStorage = supabaseStorage,
): Promise<void> {
  await markBusinessDocDeleted(db, input.shopId, input.path);
  await storage.remove(input.path);
}

/**
 * 샵의 등록증을 새 파일로 바꾸고 원본을 지운다. 원본을 기다리던 '가리기 대기'도 끝낸다.
 * 새 파일의 경로를 돌려주고, 새 파일을 올리지 못하면 아무것도 바꾸지 않고 null.
 * 그 사이 원장님이나 운영자가 다른 등록증으로 바꿨으면 새 등록증은 건드리지 않고, 방금 올린 파일과 원본만 지운다.
 * 원본을 지우지 못하면 어느 샵도 가리키지 않는 파일로 남아 매일 하는 정리(business-doc-cleanup.ts)가 지운다
 */
export async function replaceBusinessDoc(
  db: DbWriter,
  input: { shopId: string; path: string; file: AiFile },
  storage: BusinessDocStorage = supabaseStorage,
): Promise<string | null> {
  const newPath = siblingBusinessDocPath(input.path, input.file.mediaType);
  if (!(await storage.upload(newPath, input.file))) return null;
  const updated = await db
    .update(shops)
    .set({ businessDocPath: newPath })
    .where(and(eq(shops.id, input.shopId), eq(shops.businessDocPath, input.path)))
    .returning({ id: shops.id });
  await clearDocWait(db, { shopId: input.shopId, path: input.path });
  if (updated.length === 0) await storage.remove(newPath);
  await storage.remove(input.path);
  return newPath;
}
