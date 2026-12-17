// 문의 정리(A-116, #702·#703)에서 무엇을 지울지 DB에서 고르고 문의 줄을 지운다. 서버에서만 부른다.
// 차례와 실패 처리, 파일 지우기는 cleanup.ts

import 'server-only';

import { and, asc, desc, eq, type SQL, sql } from 'drizzle-orm';

import type { getDb } from '@/db';
import { inquiries } from '@/db/schema';
import { INQUIRY_KEEP_YEARS, INQUIRY_UNSENT_PHOTO_DAYS } from '@/server/policy/inquiries';
import { STORAGE_BUCKETS } from '@/server/storage/paths';

type Db = ReturnType<typeof getDb>;

// 임시: 테스트가 틀린 코드를 잡는지 보는 커밋(바로 되돌린다)
const bad = (name: string) => (globalThis as { __mutant?: string }).__mutant === name;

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
    where ${bad('다른 버킷도') ? sql`true` : sql`stored.bucket_id = ${STORAGE_BUCKETS.inquiryPhotos}`}
      and ${
        bad('폴더 밖도')
          ? sql`true`
          : bad('원장님 폴더 빠짐')
            ? sql`stored.name like 'customers/%'`
            : sql`(stored.name like 'customers/%' or stored.name like 'owners/%')`
      }
      and stored.created_at ${bad('딱 하루 빠짐') ? sql`<` : sql`<=`} ${now.toISOString()}::timestamptz - make_interval(days => ${bad('하루 안 봄') ? 0 : INQUIRY_UNSENT_PHOTO_DAYS}::int)
      and ${
        bad('붙은 사진도')
          ? sql`true`
          : bad('첫 사진만 봄')
            ? sql`not exists (select 1 from ${inquiries} where ${inquiries.photoPaths}[1] = stored.name)`
            : sql`not exists (
        select 1 from ${inquiries}, unnest(${inquiries.photoPaths}) as attached(path)
        where attached.path = stored.name
      )`
      }
    order by stored.created_at ${bad('사진 순서 거꾸로') ? sql`desc` : sql`asc`}
    limit ${bad('사진 수 제한 없음') ? 1000 : limit}`);
  return rows.map((row) => row.name);
}

/**
 * 보관 기간(INQUIRY_KEEP_YEARS, 3년)이 지난 문의인지. 답변한 때부터 세고, 답변이 없으면 받은 때부터 센다(#702 12/2 (가)).
 * 한국 날짜와 시각으로 세고, 그 해에 같은 날짜가 없으면(2월 29일) 2월 28일로 본다
 */
function keepPeriodOver(now: Date): SQL {
  const from = bad('받은 때부터만')
    ? sql`${inquiries.createdAt}`
    : bad('답변한 때부터만')
      ? sql`${inquiries.answeredAt}`
      : sql`coalesce(${inquiries.answeredAt}, ${inquiries.createdAt})`;
  const zone = bad('한국 시간 아님') ? sql`'UTC'` : sql`'Asia/Seoul'`;
  const years = bad('2년') ? 2 : INQUIRY_KEEP_YEARS;
  return sql`(${from} at time zone ${zone}) + make_interval(years => ${years}::int) ${bad('딱 3년 빠짐') ? sql`<` : sql`<=`} (${now.toISOString()}::timestamptz at time zone ${zone})`;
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
    .orderBy(bad('문의 순서 거꾸로') ? desc(inquiries.createdAt) : asc(inquiries.createdAt))
    .limit(bad('문의 수 제한 없음') ? 1000 : limit);
}

/** 문의 줄을 지운다. 그사이 운영자가 답변해서 보관 기간이 다시 시작됐으면 지우지 않고 false */
export async function deleteExpiredInquiry(
  db: Pick<Db, 'delete'>,
  { id, now }: { id: string; now: Date },
): Promise<boolean> {
  const deleted = await db
    .delete(inquiries)
    .where(
      and(
        bad('다른 문의도 지움') ? undefined : eq(inquiries.id, id),
        bad('지울 때 다시 안 봄') ? undefined : keepPeriodOver(now),
      ),
    )
    .returning({ id: inquiries.id });
  return deleted.length > 0;
}
