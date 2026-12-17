// 문의 정리(A-116, #702·#703)에서 무엇을 지울지 DB에서 고르고 문의 줄을 지운다. 서버에서만 부른다.
// 차례와 실패 처리, 파일 지우기는 cleanup.ts

import 'server-only';

import { and, asc, eq, type SQL, sql } from 'drizzle-orm';

import type { getDb } from '@/db';
import { inquiries } from '@/db/schema';
import { INQUIRY_KEEP_YEARS, INQUIRY_UNSENT_PHOTO_DAYS } from '@/server/policy/inquiries';
import { STORAGE_BUCKETS } from '@/server/storage/paths';

type Db = ReturnType<typeof getDb>;

/**
 * 올린 지 INQUIRY_UNSENT_PHOTO_DAYS(1일)가 지났는데 어느 문의에도 붙지 않은 사진의 경로를 오래된 것부터 준다.
 * 파일 목록은 storage.objects에서 읽기만 한다. 서버가 만드는 두 폴더(customers·owners) 밖의 파일은 고르지 않는다
 */
export async function selectUnsentPhotos(
  db: Pick<Db, 'execute'>,
  { now, limit }: { now: Date; limit: number },
): Promise<string[]> {
  const rows = await db.execute<{ name: string }>(sql`
    select stored.name
    from storage.objects as stored
    where stored.bucket_id = ${STORAGE_BUCKETS.inquiryPhotos}
      and (stored.name like 'customers/%' or stored.name like 'owners/%')
      and stored.created_at <= ${now.toISOString()}::timestamptz - make_interval(days => ${INQUIRY_UNSENT_PHOTO_DAYS}::int)
      and not exists (
        select 1 from ${inquiries}, unnest(${inquiries.photoPaths}) as attached(path)
        where attached.path = stored.name
      )
    order by stored.created_at
    limit ${limit}`);
  return rows.map((row) => row.name);
}

/**
 * 보관 기간(INQUIRY_KEEP_YEARS, 3년)이 지난 문의인지. 답변한 때부터 세고, 답변이 없으면 받은 때부터 센다(#702 12/2 (가)).
 * 한국 날짜와 시각으로 세고, 그 해에 같은 날짜가 없으면(2월 29일) 2월 28일로 본다
 */
function keepPeriodOver(now: Date): SQL {
  return sql`(coalesce(${inquiries.answeredAt}, ${inquiries.createdAt}) at time zone 'Asia/Seoul') + make_interval(years => ${INQUIRY_KEEP_YEARS}::int) <= (${now.toISOString()}::timestamptz at time zone 'Asia/Seoul')`;
}

/** 보관 기간이 지난 문의와 붙은 사진 경로. 받은 지 오래된 것부터 */
export async function selectExpiredInquiries(
  db: Pick<Db, 'select'>,
  { now, limit }: { now: Date; limit: number },
): Promise<{ id: string; photoPaths: string[] }[]> {
  return db
    .select({ id: inquiries.id, photoPaths: inquiries.photoPaths })
    .from(inquiries)
    .where(keepPeriodOver(now))
    .orderBy(asc(inquiries.createdAt), asc(inquiries.id))
    .limit(limit);
}

/** 문의 줄을 지운다. 그사이 운영자가 답변해서 보관 기간이 다시 시작됐으면 지우지 않고 false */
export async function deleteExpiredInquiry(
  db: Pick<Db, 'delete'>,
  { id, now }: { id: string; now: Date },
): Promise<boolean> {
  const deleted = await db
    .delete(inquiries)
    .where(and(eq(inquiries.id, id), keepPeriodOver(now)))
    .returning({ id: inquiries.id });
  return deleted.length > 0;
}
