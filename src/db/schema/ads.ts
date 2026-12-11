// 광고 테이블 (docs/schema-v1.md 7장, A-110, #720 12/4 nnoinn 승인, 0032).
// 운영자가 광고 그림·제목·주소·기간을 넣고 켜고 끈다. 그림은 공개 버킷 ad-images(누구나 보는 그림, (가))에 둔다.

import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  uuid,
} from 'drizzle-orm/pg-core';

import { ACCOUNT_TYPES, type AccountType, profiles } from './accounts';
import { createdAt, inValues, timestamptz, updatedAt } from './types';

/**
 * 광고 자리. 대상(고객·원장님)마다 쓸 수 있는 자리가 다르다.
 * 고객: home_banner(홈 배너)·list_card(목록 사이 카드), 원장님: dashboard_banner(대시보드 배너)·owner_benefit(사장님 혜택).
 * '추천 샵'은 S-602가 생기면 더한다
 */
export const AD_PLACEMENTS = {
  customer: ['home_banner', 'list_card'],
  owner: ['dashboard_banner', 'owner_benefit'],
} as const satisfies Record<AccountType, readonly string[]>;
export type AdPlacement = (typeof AD_PLACEMENTS)[AccountType][number];

/**
 * 광고 (A-110). starts_at부터 ends_at 전까지, 켜 둔(enabled) 광고만 그 자리에 sort_order 순으로 보인다.
 * 주소가 https인지, 그림 경로가 ad-images 버킷 것인지는 저장 함수가 본다. 지우지 않고 끈다.
 * 운영자 등록·고치기·켜고 끄기는 admin_actions에 남긴다
 */
export const ads = pgTable(
  'ads',
  {
    id: uuid().primaryKey().defaultRandom(),
    // 보는 사람: customer / owner
    audience: text().notNull(),
    // 자리(AD_PLACEMENTS의 대상에 맞는 값)
    placement: text().notNull(),
    // 그림 경로(배너는 3:1, 목록 사이 카드는 정사각형). 공개 버킷 ad-images 안
    imagePath: text().notNull(),
    // 제목. 그림 대체 글로도 쓴다
    title: text().notNull(),
    // 설명 한 줄(선택). 목록 사이 카드가 제목 아래에 쓴다(#751). 배너 자리는 그림만이라 쓰지 않는다. 길이는 저장 함수가 본다
    description: text(),
    // 누르면 열 주소(https만, 저장 함수가 본다)
    linkUrl: text().notNull(),
    startsAt: timestamptz().notNull(),
    endsAt: timestamptz().notNull(),
    // 같은 자리 안의 순서(작은 것부터)
    sortOrder: integer().notNull().default(0),
    enabled: boolean().notNull().default(true),
    // 등록한 운영자
    createdBy: uuid()
      .notNull()
      .references(() => profiles.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('ads_audience_check', inValues(t.audience, ACCOUNT_TYPES)),
    // 자리는 대상에 맞는 값만(고객 자리는 audience = customer일 때만)
    check(
      'ads_placement_check',
      sql.join(
        ACCOUNT_TYPES.map(
          (audience) =>
            sql`(${t.audience} = ${sql.raw(`'${audience}'`)} and ${inValues(t.placement, AD_PLACEMENTS[audience])})`,
        ),
        sql` or `,
      ),
    ),
    check('ads_title_check', sql`btrim(${t.title}) <> ''`),
    // 설명은 비우면 null이고 빈칸만인 글은 받지 않는다
    check('ads_description_check', sql`${t.description} is null or btrim(${t.description}) <> ''`),
    check('ads_period_check', sql`${t.endsAt} > ${t.startsAt}`),
    // 지금 보일 광고(대상·자리마다 켠 것, 시작한 것)
    index('ads_live_idx').on(t.audience, t.placement, t.enabled, t.startsAt),
  ],
).enableRLS();

/**
 * 광고 날짜별 보인 수·누른 수 (A-110, (가)). 광고 하나 × 한국 날짜 하나에 한 줄이고, 보이거나 누를 때 숫자를 1씩 올린다.
 * 기간별 성과와 노출·클릭 과금의 근거다. 누가 봤는지는 남기지 않는다
 */
export const adDailyStats = pgTable(
  'ad_daily_stats',
  {
    adId: uuid()
      .notNull()
      .references(() => ads.id),
    // 한국 날짜
    statDate: date({ mode: 'string' }).notNull(),
    impressions: integer().notNull().default(0),
    clicks: integer().notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.adId, t.statDate] }),
    check('ad_daily_stats_counts_check', sql`${t.impressions} >= 0 and ${t.clicks} >= 0`),
  ],
).enableRLS();
