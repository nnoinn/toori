// 운영자 광고 목록 조회 (A-110 ②). /admin/ads가 부른다. 운영자 확인(ensureAdminPage) 뒤에 부른다.

import 'server-only';

import { asc, eq, sql } from 'drizzle-orm';

import type { getDb } from '@/db';
import { adDailyStats, ads } from '@/db/schema';
import type { AccountType } from '@/db/schema/accounts';
import type { AdImageCrop, AdPlacement } from '@/db/schema/ads';

type DbReader = Pick<ReturnType<typeof getDb>, 'select'>;

export type AdminAdRow = {
  id: string;
  audience: AccountType;
  placement: AdPlacement;
  imagePath: string;
  /** 원래 그림과 고른 영역(#1078). 예전 광고는 둘 다 null */
  imageSourcePath: string | null;
  imageCrop: AdImageCrop | null;
  title: string;
  description: string | null;
  linkUrl: string;
  startsAt: Date;
  endsAt: Date;
  sortOrder: number;
  enabled: boolean;
  /** 지금까지 보인 수·누른 수 합계 */
  impressions: number;
  clicks: number;
};

/** 모든 광고(꺼진 것·끝난 것 포함). 자리 → 순서 → 먼저 만든 것 순. 보인 수·누른 수는 날짜별 줄을 더한다 */
export async function selectAdminAds(db: DbReader): Promise<AdminAdRow[]> {
  const totals = db
    .select({
      adId: adDailyStats.adId,
      impressions: sql<number>`sum(${adDailyStats.impressions})::int`.as('impressions'),
      clicks: sql<number>`sum(${adDailyStats.clicks})::int`.as('clicks'),
    })
    .from(adDailyStats)
    .groupBy(adDailyStats.adId)
    .as('totals');
  const rows = await db
    .select({
      id: ads.id,
      audience: ads.audience,
      placement: ads.placement,
      imagePath: ads.imagePath,
      imageSourcePath: ads.imageSourcePath,
      imageCrop: ads.imageCrop,
      title: ads.title,
      description: ads.description,
      linkUrl: ads.linkUrl,
      startsAt: ads.startsAt,
      endsAt: ads.endsAt,
      sortOrder: ads.sortOrder,
      enabled: ads.enabled,
      impressions: sql<number>`coalesce(${totals.impressions}, 0)`,
      clicks: sql<number>`coalesce(${totals.clicks}, 0)`,
    })
    .from(ads)
    .leftJoin(totals, eq(totals.adId, ads.id))
    .orderBy(asc(ads.placement), asc(ads.sortOrder), asc(ads.createdAt), asc(ads.id));
  return rows.map((row) => ({
    ...row,
    audience: row.audience as AccountType,
    placement: row.placement as AdPlacement,
    impressions: Number(row.impressions),
    clicks: Number(row.clicks),
  }));
}
