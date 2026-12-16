// 사업자등록증 파일 내려받기·지우기 (입점 심사 A-101·A-115). 서버에서만 부른다.
// 비공개 버킷 business-docs를 관리자 연결로 다룬다. 부르는 쪽(심사 흐름)이 DB에 저장된 경로만 넘기고, 화면에서는 부르지 않는다.

import 'server-only';

import { and, eq, notLike, sql } from 'drizzle-orm';

import type { getDb } from '@/db';
import { shops } from '@/db/schema';
import type { AiFile } from '@/server/ai/read-files';
import { createSupabaseAdminClient } from '@/server/supabase/admin';

import {
  businessDocContentType,
  DELETED_DOC_PREFIX,
  deletedDocOriginalPath,
  STORAGE_BUCKETS,
} from './paths';

/** 등록증 파일을 받아 AI에게 넘길 모양으로. 형식을 모르거나, 파일이 없거나, 받지 못하면 null */
export async function downloadBusinessDoc(path: string): Promise<AiFile | null> {
  const mediaType = businessDocContentType(path);
  if (!mediaType) return null;
  const { data, error } = await createSupabaseAdminClient()
    .storage.from(STORAGE_BUCKETS.businessDocs)
    .download(path);
  if (error || !data) return null;
  return { bytes: new Uint8Array(await data.arrayBuffer()), mediaType };
}

/**
 * 샵의 등록증을 '지움'으로 표시하고, 지울 파일의 경로를 돌려준다. 이미 지웠거나 등록증이 없으면 null.
 * 표시를 저장한 뒤에(트랜잭션이 끝난 뒤) removeBusinessDocFile로 파일을 지운다
 */
export async function markBusinessDocDeleted(
  db: Pick<ReturnType<typeof getDb>, 'update'>,
  shopId: string,
): Promise<string | null> {
  const [marked] = await db
    .update(shops)
    .set({ businessDocPath: sql`${DELETED_DOC_PREFIX} || ${shops.businessDocPath}` })
    .where(and(eq(shops.id, shopId), notLike(shops.businessDocPath, `${DELETED_DOC_PREFIX}x%`)))
    .returning({ path: shops.businessDocPath });
  return marked?.path ? deletedDocOriginalPath(marked.path) : null;
}

/**
 * 등록증 파일을 지운다. 되돌릴 수 없다. 실패해도 던지지 않는다.
 * '지움'으로 표시된 샵의 파일이 남아 있으면 매일 하는 정리(business-doc-cleanup.ts)가 다음 정리 때 바로 다시 지운다
 */
export async function removeBusinessDocFile(path: string): Promise<void> {
  try {
    const { error } = await createSupabaseAdminClient()
      .storage.from(STORAGE_BUCKETS.businessDocs)
      .remove([path]);
    if (error) console.error('[business-docs] 등록증 지우기 실패:', error.message);
  } catch (error) {
    console.error(
      '[business-docs] 등록증 지우기 실패:',
      error instanceof Error ? error.name : 'unknown',
    );
  }
}
