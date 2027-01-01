// 운영자 광고 관리(A-110 ②) 저장. 서버에서만 부른다. 운영자 함수(admin.ts)가 트랜잭션 안에서 부른다.

import 'server-only';

import { and, eq, ne, sql } from 'drizzle-orm';

import type { getDb } from '@/db';
import { ads } from '@/db/schema';
import { STORAGE_BUCKETS } from '@/server/storage/paths';

import type { AdCurrentImages, AdFields } from './admin-rules';

type Db = ReturnType<typeof getDb>;
type DbReader = Pick<Db, 'select'>;
type DbWriter = Pick<Db, 'insert' | 'update' | 'select'>;
type DbExecutor = Pick<Db, 'execute'>;

/**
 * 광고를 화면이 정한 번호(id)로 넣는다. 그 번호로 이미 넣은 광고가 있으면(연결이 끊긴 뒤 다시 누름) 넣지 않고 false
 */
export async function insertAdRow(
  db: DbWriter,
  input: AdFields & { id: string; createdBy: string },
): Promise<boolean> {
  const rows = await db
    .insert(ads)
    .values(input)
    .onConflictDoNothing({ target: ads.id })
    .returning({ id: ads.id });
  return rows.length > 0;
}

/** 고치기 전에 읽는 광고의 지금 그림과 원래 그림의 경로. 없는 광고면 null */
export async function readAdImages(db: DbReader, adId: string): Promise<AdCurrentImages | null> {
  const [row] = await db
    .select({ imagePath: ads.imagePath, imageSourcePath: ads.imageSourcePath })
    .from(ads)
    .where(eq(ads.id, adId));
  return row ?? null;
}

/**
 * 광고 값을 바꾼다. 없는 광고면 false. 켜짐은 바꾸지 않는다(켜기·끄기는 updateAdEnabled만. 고치기 창을 연 사이 다른 운영자가
 * 끈 광고가 다시 켜지지 않게)
 */
export async function updateAdRow(
  db: DbWriter,
  input: AdFields & { adId: string; now: Date },
): Promise<boolean> {
  const rows = await db
    .update(ads)
    .set({
      audience: input.audience,
      placement: input.placement,
      imagePath: input.imagePath,
      imageSourcePath: input.imageSourcePath,
      imageCrop: input.imageCrop,
      title: input.title,
      description: input.description,
      linkUrl: input.linkUrl,
      startsAt: input.startsAt,
      endsAt: input.endsAt,
      sortOrder: input.sortOrder,
      updatedAt: input.now,
    })
    .where(eq(ads.id, input.adId))
    .returning({ id: ads.id });
  return rows.length > 0;
}

/** 켜기·끄기. 바뀌었으면 'changed', 이미 그 상태면 'same', 없는 광고면 'not_found' */
export async function updateAdEnabled(
  db: DbWriter,
  input: { adId: string; enabled: boolean; now: Date },
): Promise<'changed' | 'same' | 'not_found'> {
  const changed = await db
    .update(ads)
    .set({ enabled: input.enabled, updatedAt: input.now })
    .where(and(eq(ads.id, input.adId), ne(ads.enabled, input.enabled)))
    .returning({ id: ads.id });
  if (changed.length > 0) return 'changed';
  const [exists] = await db.select({ id: ads.id }).from(ads).where(eq(ads.id, input.adId));
  return exists ? 'same' : 'not_found';
}

/** 광고 그림이 버킷에 실제로 있는지(storage.objects, 읽기만. 문의 사진 확인과 같다) */
export async function isAdImageStored(db: DbExecutor, path: string): Promise<boolean> {
  const rows = await db.execute<{ name: string }>(
    sql`select name from storage.objects where bucket_id = ${STORAGE_BUCKETS.adImages} and name = ${path}`,
  );
  return rows.length > 0;
}
