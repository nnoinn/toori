// 쓰이지 않는 사업자등록증 지우기 (#478, 11/17 nnoinn, #116 리뷰). 서버에서만 부른다.
// 매일 오후 1시 새 매물 알림 예약 작업(/api/cron/slot-digest)이 알림을 보내기 전에 부르고, 지운 수가 예약 작업 기록에 남는다.
//
// 등록증은 비공개 버킷 business-docs에 있다(paths.ts): 가입 중 users/{userId}/…, 반려 뒤 다시 낼 때 shops/{shopId}/….
// 샵에는 지금 쓰는 등록증 경로 하나만 저장한다(shops.business_doc_path). 그래서 어느 샵도 가리키지 않는 파일이 지울 후보이고,
// 쓰이지 않게 된 지 BUSINESS_DOC_KEEP_DAYS(1일)가 지나면 지운다.
// - 가입하다 그만둔 경우(그 사람의 샵이 없음): 올린 날부터 센다
// - 다시 낸 경우의 옛 등록증(그 샵이나 그 사람의 샵이 있음): 지금 쓰는 등록증을 올린 날(= 다시 낸 날)부터 센다
// '가리기 대기'인 새 등록증(business_doc_waits, A-115 #907)도 쓰는 파일로 본다. 가린 뒤나 7일이 지난 뒤에 정기 작업이 지운다.
// 지금 어느 샵이든 가리키는 파일과, 두 폴더 밖의 파일은 지우지 않는다. 고르는 계산은 business-doc-rules.ts
// 파일 목록은 DB의 storage.objects에서 읽고(읽기만), 지우기는 Storage API로 한다(표를 직접 지우면 파일이 남는다)

import 'server-only';

import { eq, isNotNull, sql } from 'drizzle-orm';

import type { getDb } from '@/db';
import { businessDocWaits, owners, shops } from '@/db/schema';
import { createSupabaseAdminClient } from '@/server/supabase/admin';

import {
  type BusinessDocObject,
  type BusinessDocRef,
  pickStaleBusinessDocs,
} from './business-doc-rules';
import { STORAGE_BUCKETS } from './paths';

type DbReader = Pick<ReturnType<typeof getDb>, 'select' | 'execute'>;

/** Storage API에 한 번에 지우라고 넘기는 파일 수 */
const REMOVE_BATCH = 100;

/** business-docs 버킷의 파일 목록(storage.objects, 읽기만) */
export async function readBusinessDocObjects(db: DbReader): Promise<BusinessDocObject[]> {
  const rows = await db.execute<{ name: string; created_at: Date | string }>(
    sql`select name, created_at from storage.objects where bucket_id = ${STORAGE_BUCKETS.businessDocs}`,
  );
  return rows.map((row) => ({ path: row.name, createdAt: new Date(row.created_at) }));
}

/** 샵마다 지금 쓰는 등록증과 가리기를 기다리는 새 등록증의 경로. 탈퇴하고 30일이 지나 등록증을 지운 샵은 뺀다(#154) */
export async function readBusinessDocRefs(db: DbReader): Promise<BusinessDocRef[]> {
  const used = await db
    .select({ shopId: shops.id, ownerUserId: owners.userId, path: shops.businessDocPath })
    .from(shops)
    .innerJoin(owners, eq(owners.id, shops.ownerId));
  const waiting = await db
    .select({ shopId: shops.id, ownerUserId: owners.userId, path: businessDocWaits.path })
    .from(businessDocWaits)
    .innerJoin(shops, eq(shops.id, businessDocWaits.shopId))
    .innerJoin(owners, eq(owners.id, shops.ownerId))
    .where(isNotNull(businessDocWaits.path));
  return [...used, ...waiting].flatMap((row) =>
    row.path === null ? [] : [{ ...row, path: row.path }],
  );
}

/** Storage에서 한 묶음을 지운다. 지웠으면 true */
async function removeBusinessDocs(paths: readonly string[]): Promise<boolean> {
  const { error } = await createSupabaseAdminClient()
    .storage.from(STORAGE_BUCKETS.businessDocs)
    .remove([...paths]);
  if (error) console.error('[business-docs] 등록증 지우기 실패:', paths.length, error.message);
  return !error;
}

export type BusinessDocCleanup =
  | {
      checked: number;
      deleted: number;
      failed: number;
      /** 시간이 다 돼서 다음 날로 미룬 파일 수. 없으면 넣지 않는다 */
      postponed?: number;
    }
  /** 목록을 읽지 못했다. 다음 날 다시 한다 */
  | { error: 'unavailable' };

/**
 * 쓰이지 않는 등록증을 지운다. 새 매물 알림 작업이 보내기 전에 부른다.
 * 실패해도 알림 작업 결과를 바꾸지 않게 던지지 않고 결과에 남긴다(예약 작업 기록의 처리 개수에 보인다).
 * hasTime이 false면 하던 묶음까지만 지우고 멈춘다. 남은 것은 다음 날 이어서 지운다
 */
export async function cleanUpBusinessDocs(
  db: DbReader,
  now: Date,
  {
    remove = removeBusinessDocs,
    hasTime = () => true,
  }: { remove?: (paths: readonly string[]) => Promise<boolean>; hasTime?: () => boolean } = {},
): Promise<BusinessDocCleanup> {
  let objects: BusinessDocObject[];
  let refs: BusinessDocRef[];
  try {
    [objects, refs] = await Promise.all([readBusinessDocObjects(db), readBusinessDocRefs(db)]);
  } catch (error) {
    console.error(
      '[business-docs] 등록증 목록 읽기 실패:',
      error instanceof Error ? error.name : error,
    );
    return { error: 'unavailable' };
  }
  const stale = pickStaleBusinessDocs(objects, refs, now);
  const result = { checked: objects.length, deleted: 0, failed: 0 };
  for (let start = 0; start < stale.length; start += REMOVE_BATCH) {
    if (!hasTime()) return { ...result, postponed: stale.length - start };
    const batch = stale.slice(start, start + REMOVE_BATCH);
    const removed = await remove(batch).catch((error: unknown) => {
      console.error(
        '[business-docs] 등록증 지우기 실패:',
        error instanceof Error ? error.name : error,
      );
      return false;
    });
    result[removed ? 'deleted' : 'failed'] += batch.length;
  }
  return result;
}
