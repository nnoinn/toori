// 쓰이지 않는 샵·디자이너 사진 지우기 (AUTH-37, 12/25 #1089). 서버에서만 부른다.
// 매일 오후 1시 새 매물 알림 예약 작업(/api/cron/slot-digest)이 알림을 보내기 전에 부르고, 지운 수가 예약 작업 기록에 남는다.
//
// 원장님이 사진을 바꾸거나 지우면 바로 파일도 지우지만(정민석), 그때 저장소가 실패하면 예전 사진이 공개 버킷(shop-images)에 남는다.
// 사진을 올린 뒤 저장하지 못하고 끝난 파일도 남는다. 주소를 아는 사람은 볼 수 있으므로 올린 지 하루가 지나면 지운다.
// 지운 사진은 되돌릴 수 없다. 그래서 서버가 만든 모양의 경로이고 DB가 가리키지 않는 파일만 고른다.
// 탈퇴한 샵은 30일 동안 되살릴 수 있고 그동안 DB가 사진을 가리키고 있어서 여기서 지우지 않는다(30일 뒤에는 withdrawal-erase.ts가 지운다).
// 파일 목록은 DB의 storage.objects에서 읽고(읽기만), 지우기는 Storage API로 한다(표를 직접 지우면 파일이 남는다)

import 'server-only';

import { sql } from 'drizzle-orm';

import type { getDb } from '@/db';
import { designers, shopImages } from '@/db/schema';
import { SHOP_IMAGE_KEEP_DAYS } from '@/server/policy/upload';
import { createSupabaseAdminClient } from '@/server/supabase/admin';

import { SHOP_IMAGE_PATH_PATTERN, STORAGE_BUCKETS } from './paths';

type DbReader = Pick<ReturnType<typeof getDb>, 'execute'>;

/** Storage API에 한 번에 지우라고 넘기는 파일 수 */
const REMOVE_BATCH = 100;

/**
 * 올린 지 SHOP_IMAGE_KEEP_DAYS(1일)가 지났는데 샵 사진도 디자이너 사진도 아닌 파일의 경로를 오래된 것부터 준다.
 * shop-images 버킷의 경로를 저장하는 칸이 늘면 여기에도 더한다(빠뜨리면 쓰는 사진을 지운다. 테스트가 칸 목록을 본다)
 */
export async function selectUnusedShopImages(db: DbReader, now: Date): Promise<string[]> {
  const rows = await db.execute<{ name: string }>(sql`
    select stored.name
    from storage.objects as stored
    where stored.bucket_id = ${STORAGE_BUCKETS.shopImages}
      and stored.name ~ ${SHOP_IMAGE_PATH_PATTERN}
      and stored.created_at <= ${now.toISOString()}::timestamptz - make_interval(days => ${SHOP_IMAGE_KEEP_DAYS}::int)
      and not exists (select 1 from ${shopImages} where ${shopImages.storagePath} = stored.name)
      and not exists (select 1 from ${designers} where ${designers.photoPath} = stored.name)
    order by stored.created_at`);
  return rows.map((row) => row.name);
}

/** Storage에서 한 묶음을 지운다. 지웠으면 true(이미 없는 파일도 지운 것으로 본다) */
async function removeShopImages(paths: readonly string[]): Promise<boolean> {
  const { error } = await createSupabaseAdminClient()
    .storage.from(STORAGE_BUCKETS.shopImages)
    .remove([...paths]);
  if (error) console.error('[shop-images] 사진 지우기 실패:', paths.length, error.message);
  return !error;
}

export type ShopImageCleanup =
  | {
      deleted: number;
      failed: number;
      /** 시간이 다 돼서 다음 날로 미룬 파일 수. 없으면 넣지 않는다 */
      postponed?: number;
    }
  /** 목록을 읽지 못했다. 다음 날 다시 한다 */
  | { error: 'unavailable' };

/**
 * 쓰이지 않는 샵·디자이너 사진을 지운다. 새 매물 알림 작업이 보내기 전에 부른다.
 * 실패해도 알림 작업 결과를 바꾸지 않게 던지지 않고 결과에 남긴다(예약 작업 기록의 처리 개수에 보인다).
 * hasTime이 false면 하던 묶음까지만 지우고 멈춘다. 남은 것은 다음 날 이어서 지운다. 경로에는 샵 id가 있어서 로그에 남기지 않는다
 */
export async function cleanUpShopImages(
  db: DbReader,
  now: Date,
  {
    remove = removeShopImages,
    hasTime = () => true,
  }: { remove?: (paths: readonly string[]) => Promise<boolean>; hasTime?: () => boolean } = {},
): Promise<ShopImageCleanup> {
  let unused: string[];
  try {
    unused = await selectUnusedShopImages(db, now);
  } catch (error) {
    console.error('[shop-images] 사진 목록 읽기 실패:', error instanceof Error ? error.name : '');
    return { error: 'unavailable' };
  }
  const result = { deleted: 0, failed: 0 };
  for (let start = 0; start < unused.length; start += REMOVE_BATCH) {
    if (!hasTime()) return { ...result, postponed: unused.length - start };
    const batch = unused.slice(start, start + REMOVE_BATCH);
    const removed = await remove(batch).catch((error: unknown) => {
      console.error('[shop-images] 사진 지우기 실패:', error instanceof Error ? error.name : '');
      return false;
    });
    result[removed ? 'deleted' : 'failed'] += batch.length;
  }
  return result;
}
