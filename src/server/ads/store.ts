// 광고(A-110, 연결 27) 조회와 보인 수·누른 수 기록. 서버에서만 부른다.
// 누가 봤는지·눌렀는지는 남기지 않고 광고 × 한국 날짜 줄의 숫자만 1씩 올린다(ad_daily_stats, #720 (가)).

import 'server-only';

import { and, asc, eq, gt, lte, sql } from 'drizzle-orm';

import type { getDb } from '@/db';
import { adDailyStats, ads } from '@/db/schema';
import type { AccountType } from '@/db/schema/accounts';
import type { AdPlacement } from '@/db/schema/ads';
import { kstDateKey } from '@/lib/time';

import { adAudienceOf } from './rules';

type Db = ReturnType<typeof getDb>;
type DbReader = Pick<Db, 'select'>;
type DbWriter = Pick<Db, 'insert' | 'select' | 'execute'>;

/** 지금 보일 광고 줄(그림은 경로) */
export type LiveAdRow = {
  id: string;
  title: string;
  description: string | null;
  imagePath: string;
};

/** 그 자리에서 지금 보일 광고: 켜 두었고 시작 ≤ 지금 < 끝. 운영자가 정한 순서(작은 것부터), 같으면 먼저 만든 것부터 */
export async function readLiveAds(
  db: DbReader,
  input: { placement: AdPlacement; now: Date },
): Promise<LiveAdRow[]> {
  return db
    .select({
      id: ads.id,
      title: ads.title,
      description: ads.description,
      imagePath: ads.imagePath,
    })
    .from(ads)
    .where(
      and(
        eq(ads.audience, adAudienceOf(input.placement)),
        eq(ads.placement, input.placement),
        eq(ads.enabled, true),
        lte(ads.startsAt, input.now),
        gt(ads.endsAt, input.now),
      ),
    )
    .orderBy(asc(ads.sortOrder), asc(ads.createdAt), asc(ads.id));
}

/**
 * 보인 수: 받은 광고 중 지금 보일 광고만 오늘(한국 날짜) 줄에 1씩 더한다. 없는 id·끝난 광고는 세지 않는다.
 * 더한 광고 수를 돌려준다. adIds는 정리된 값(normalizeImpressionIds)만 넘긴다
 */
export async function addAdImpressions(
  db: DbWriter,
  input: { adIds: string[]; now: Date },
): Promise<number> {
  if (input.adIds.length === 0) return 0;
  const now = input.now.toISOString();
  const rows = await db.execute<{ ad_id: string }>(sql`
    insert into "ad_daily_stats" ("ad_id", "stat_date", "impressions")
    select a."id", ${kstDateKey(input.now)}::date, 1
    from "ads" a
    where a."id" in ${input.adIds}
      and a."enabled"
      and a."starts_at" <= ${now}::timestamptz
      and a."ends_at" > ${now}::timestamptz
    on conflict ("ad_id", "stat_date")
      do update set "impressions" = "ad_daily_stats"."impressions" + 1
    returning "ad_id"`);
  return rows.length;
}

/** 누른 광고의 보낼 곳과 지금 보일 광고인지 판단에 쓸 값. 없으면 null */
export async function readAdClickTarget(
  db: DbReader,
  adId: string,
): Promise<{
  audience: AccountType;
  linkUrl: string;
  enabled: boolean;
  startsAt: Date;
  endsAt: Date;
} | null> {
  const [row] = await db
    .select({
      audience: ads.audience,
      linkUrl: ads.linkUrl,
      enabled: ads.enabled,
      startsAt: ads.startsAt,
      endsAt: ads.endsAt,
    })
    .from(ads)
    .where(eq(ads.id, adId));
  return row ? { ...row, audience: row.audience as AccountType } : null;
}

/** 누른 수: 오늘(한국 날짜) 줄에 1 더한다. 세도 되는지는 부르는 쪽이 decideAdClick으로 먼저 본다 */
export async function addAdClick(db: DbWriter, input: { adId: string; now: Date }): Promise<void> {
  await db
    .insert(adDailyStats)
    .values({ adId: input.adId, statDate: kstDateKey(input.now), clicks: 1 })
    .onConflictDoUpdate({
      target: [adDailyStats.adId, adDailyStats.statDate],
      set: { clicks: sql`${adDailyStats.clicks} + 1` },
    });
}
