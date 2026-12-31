// 알림·관심 테이블 (docs/schema-v1.md 7장, X-505-1, S-404, S-400, C-601, C-602, C-209, C-211).
// 고객의 현재 위치와 고른 동네는 DB에 저장하지 않는다(브라우저 쿠키, #19 D9).

import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { SHOP_CATEGORY_KEYS } from '@/server/policy/catalog';
import { TIME_FILTER_RANGES } from '@/server/policy/filters';

import { ACCOUNT_TYPES, customers, profiles } from './accounts';
import { shops } from './shops';
import { slots, slotWindows } from './slots';
import { createdAt, inValues, timestamptz, updatedAt } from './types';

/** 알림 채널. 앱 단계에서 app_push를 더한다 */
export const NOTIFICATION_CHANNELS = ['web_push'] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];

/**
 * 푸시 알림 보낸 결과. no_device: 푸시 알림을 켠 기기가 없어서 보내지 않았다(알림함에는 남는다, #371).
 * 보내는 동안에는 failed와 error의 보내는 중 표시(sending:시각)로 두고, 한 기기라도 받은 뒤에 sent로 바꾼다(#1023 서-12).
 * inbox_only: 처음부터 푸시를 보내지 않는 알림이다(알림함에만, 공지 A-107, #616). 알림 목록 화면과 [다시 보내기]에 올라가지 않는다.
 * 화면 안내(투리를 보고 있을 때 위 가운데 5초)는 기기와 상관없이 1분마다 새 알림을 확인해서 띄운다
 */
export const NOTIFICATION_STATUSES = ['sent', 'failed', 'no_device', 'inbox_only'] as const;
export type NotificationStatus = (typeof NOTIFICATION_STATUSES)[number];

/** 웹 푸시 구독. 기기(endpoint)+계정 종류(고객/원장님)마다 하나다. 한 기기에서 켜 둔 계정의 알림을 모두 받는다(#131) */
export const pushSubscriptions = pgTable(
  'push_subscriptions',
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: uuid()
      .notNull()
      .references(() => profiles.id),
    accountType: text().notNull(),
    endpoint: text().notNull(),
    p256dh: text().notNull(),
    auth: text().notNull(),
    // 기기 정보
    userAgent: text(),
    createdAt: createdAt(),
  },
  (t) => [
    unique('push_subscriptions_endpoint_account_type_unique').on(t.endpoint, t.accountType),
    check('push_subscriptions_account_type_check', inValues(t.accountType, ACCOUNT_TYPES)),
  ],
).enableRLS();

/**
 * 알림 기록이자 알림함(#371). 받는 계정마다 늘 한 줄 남기고(푸시 알림을 켠 기기가 없어도), 최근 90일(NOTIFICATION_INBOX_DAYS)을
 * 알림함에 보여 준 뒤 매일 정리 작업으로 지운다. dedupe_key로 같은 알림을 두 번 남기거나 보내지 않는다
 */
export const notifications = pgTable(
  'notifications',
  {
    id: uuid().primaryKey().defaultRandom(),
    // 받는 사람
    userId: uuid()
      .notNull()
      .references(() => profiles.id),
    accountType: text().notNull(),
    // 예: reservation.confirmed, reservation.reminder, shop.approved
    event: text().notNull(),
    channel: text().notNull(),
    // 예: reminder:15m:예약ID. 같은 알림 막기는 받는 계정마다 따로 한다(아래 unique, S-415 #793 12/8 고를 것 3 (가)).
    // 한 샵 알림이 디자이너의 계정·원장님·매니저에게 같은 키로 한 줄씩 남는다
    dedupeKey: text().notNull(),
    // 알림함에 보이는 제목·내용·누르면 열 주소. { title, body, url }.
    // 조건 알림 아침 모음은 담긴 매물·시간대 id를 itemIds로 같이 남긴다(#750 12/11).
    // 예약 리마인드는 푸시가 소용없어지는 시각을 expiresAt(ISO)으로 같이 남긴다(#1023 서-10)
    payload: jsonb().notNull(),
    status: text().notNull(),
    error: text(),
    // 알림함에서 읽은 시각. 비어 있으면 안 읽음(종의 숫자, #371)
    readAt: timestamptz(),
    createdAt: createdAt(),
  },
  (t) => [
    check('notifications_account_type_check', inValues(t.accountType, ACCOUNT_TYPES)),
    check('notifications_channel_check', inValues(t.channel, NOTIFICATION_CHANNELS)),
    check('notifications_status_check', inValues(t.status, NOTIFICATION_STATUSES)),
    // 키를 맨 앞에 두어, 키만으로 "이미 보냈는지" 찾는 곳(리마인드·별점 모달·2년 확인)도 이 인덱스를 쓴다
    uniqueIndex('notifications_dedupe_key_user_unique').on(t.dedupeKey, t.userId, t.accountType),
    // 알림함(받는 사람·계정 종류마다 최근 순)과 안 읽은 수를 이 순서로 찾는다(#371)
    index('notifications_inbox_idx').on(t.userId, t.accountType, t.createdAt, t.id),
    // 차례를 기다리는 푸시를 먼저 저장한 것부터 꺼낸다(NOTI-25, #1113). 'queued:'는 push-sending.ts의 QUEUED_PREFIX와 같아야
    // DB가 이 인덱스를 쓴다(push-queue-index.db.test.ts가 지킨다)
    index('notifications_push_queue_idx')
      .on(t.createdAt, t.id)
      .where(sql`${t.status} = 'failed' and ${t.error} like 'queued:%'`),
  ],
).enableRLS();

/** 관심 동네 */
export const interestAreas = pgTable(
  'interest_areas',
  {
    id: uuid().primaryKey().defaultRandom(),
    customerId: uuid()
      .notNull()
      .references(() => customers.id),
    sigunguCode: text().notNull(),
    createdAt: createdAt(),
  },
  (t) => [unique('interest_areas_customer_sigungu_unique').on(t.customerId, t.sigunguCode)],
).enableRLS();

/** 관심 샵 (C-209, C-211). 화면 이름은 '찜'에서 '관심'으로 바뀌었고(3단계 C-211), 표 이름은 그대로 둔다(#616) */
export const favorites = pgTable(
  'favorites',
  {
    id: uuid().primaryKey().defaultRandom(),
    customerId: uuid()
      .notNull()
      .references(() => customers.id),
    shopId: uuid()
      .notNull()
      .references(() => shops.id),
    createdAt: createdAt(),
  },
  (t) => [unique('favorites_customer_shop_unique').on(t.customerId, t.shopId)],
).enableRLS();

/**
 * 관심 매물 (C-211, #616, 11/27). 한 시술 매물(slot_id)이나 시간대 매물(window_id) 중 하나에 관심 표시한다(목록 카드가 따로 있어서).
 * 끄면 줄을 지운다(관심 샵과 같다). 매물이 예약·마감돼도 줄은 그대로 두고 화면이 '마감된 매물' 칸으로 옮긴다.
 * 시간대 안에서 손님이 홀딩해 만든 매물(slots.window_id 있음)은 카드가 없어서 저장 함수가 막는다. 고객이 탈퇴하면 지운다
 */
export const slotInterests = pgTable(
  'slot_interests',
  {
    id: uuid().primaryKey().defaultRandom(),
    customerId: uuid()
      .notNull()
      .references(() => customers.id),
    slotId: uuid().references(() => slots.id),
    windowId: uuid().references(() => slotWindows.id),
    createdAt: createdAt(),
  },
  (t) => [
    check('slot_interests_target_check', sql`(${t.slotId} is null) <> (${t.windowId} is null)`),
    // 빈 값끼리는 같지 않아서, 매물 관심과 시간대 관심이 서로를 막지 않는다
    unique('slot_interests_customer_slot_unique').on(t.customerId, t.slotId),
    unique('slot_interests_customer_window_unique').on(t.customerId, t.windowId),
    // 관심 화면 목록(고객마다 최근 순)
    index('slot_interests_customer_created_at_idx').on(t.customerId, t.createdAt),
  ],
).enableRLS();

/** 조건 알림의 시간대 키. 목록 필터의 서비스 시작 시각 구간(TIME_FILTER_RANGES)과 같다 */
export const ALERT_TIME_RANGE_KEYS = TIME_FILTER_RANGES.map((r) => r.key);

/** 조건 알림의 요일. 0(일)~6(토), 한국 시간 기준 */
export const ALERT_WEEKDAYS = [0, 1, 2, 3, 4, 5, 6] as const;

/**
 * 조건 알림 (C-604, #720 12/4 nnoinn 승인, 0032). 손님이 정한 조건(요일·시간대·최대 판매가·동네·업종·최소 할인율)에
 * 맞는 매물이 게시되면 바로 알림을 보낸다. 비운 조건은 "상관없음"이다(빈 목록이면 모든 요일·모든 시간).
 * 한 사람 몇 개까지(🟡 5개)와 조건이 하나도 없는지는 저장 함수가 정책 값으로 본다. 같은 매물 한 번·하루 최대 횟수는
 * 알림 기록(notifications)과 중복 방지 키로 센다((가)). 밤 9시~아침 8시에 게시된 매물은 밤에도 받기(night_alert)를
 * 켠 손님만 바로 받고, 나머지는 아침 8시 작업이 다시 맞춰 손님마다 하나로 모아 보낸다((가)). 고객이 탈퇴하면 지운다
 */
export const alertConditions = pgTable(
  'alert_conditions',
  {
    id: uuid().primaryKey().defaultRandom(),
    customerId: uuid()
      .notNull()
      .references(() => customers.id),
    // 요일(0 일요일~6 토요일). 빈 목록이면 모든 요일
    weekdays: smallint()
      .array()
      .notNull()
      .default(sql`'{}'::smallint[]`),
    // 서비스 시작 시각 구간 키(ALERT_TIME_RANGE_KEYS). 빈 목록이면 모든 시간
    timeRanges: text()
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    // 최소·최대 판매가(원, 고른 옵션 빼고 매물 판매가). 하나씩 비울 수 있고, 비면 상관없음(최소는 #932, 0043)
    minSalePrice: integer(),
    maxSalePrice: integer(),
    // 동네(관심 동네와 같은 시군구 코드). 비면 상관없음
    sigunguCode: text(),
    // 업종(SHOP_CATEGORY_KEYS). 비면 둘 다
    category: text(),
    // 최소 할인율(%). 비면 상관없음
    minDiscountRate: smallint(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check(
      'alert_conditions_weekdays_check',
      sql`${t.weekdays} <@ array[${sql.raw(ALERT_WEEKDAYS.join(', '))}]::smallint[]`,
    ),
    check(
      'alert_conditions_time_ranges_check',
      sql`${t.timeRanges} <@ array[${sql.raw(ALERT_TIME_RANGE_KEYS.map((k) => `'${k}'`).join(', '))}]::text[]`,
    ),
    check(
      'alert_conditions_max_sale_price_check',
      sql`${t.maxSalePrice} is null or ${t.maxSalePrice} > 0`,
    ),
    check(
      'alert_conditions_min_sale_price_check',
      sql`${t.minSalePrice} is null or ${t.minSalePrice} > 0`,
    ),
    check(
      'alert_conditions_sale_price_range_check',
      sql`${t.minSalePrice} is null or ${t.maxSalePrice} is null or ${t.minSalePrice} <= ${t.maxSalePrice}`,
    ),
    check(
      'alert_conditions_category_check',
      sql`${t.category} is null or ${inValues(t.category, SHOP_CATEGORY_KEYS)}`,
    ),
    check(
      'alert_conditions_min_discount_rate_check',
      sql`${t.minDiscountRate} is null or ${t.minDiscountRate} between 10 and 50`,
    ),
    // 고객마다 조건 목록, 게시될 때 맞출 조건 읽기
    index('alert_conditions_customer_id_idx').on(t.customerId),
  ],
).enableRLS();

/** 공지 대상: 전체 / 고객만 / 원장님만 (A-107) */
export const NOTICE_AUDIENCES = ['all', 'customer', 'owner'] as const;
export type NoticeAudience = (typeof NOTICE_AUDIENCES)[number];

/**
 * 공지 (A-107, #616, 11/27 제안·11/29 nnoinn 승인). 운영자가 쓰면 그때 있는 대상 계정마다 알림함에 "[공지] 제목"을 넣고(notifications, inbox_only),
 * 고객·원장님 화면 위쪽 띠로 쓴 때부터 banner_ends_at까지 보여 준다. 띠 기간이 겹치면 가장 최근 공지 하나만 띠로 보여 준다.
 * 제목·본문은 쓴 뒤 고치지 않는다(알림함에 들어간 제목과 달라지지 않게). 띠를 일찍 내리면 banner_ends_at을 그때로 바꾼다.
 * 사용자가 닫은 공지는 계정이 아니라 기기 쿠키에 기억한다((가), 로그인하지 않은 손님도 닫을 수 있다). 쓰기·내리기는 admin_actions에 남긴다
 */
export const notices = pgTable(
  'notices',
  {
    id: uuid().primaryKey().defaultRandom(),
    title: text().notNull(),
    body: text().notNull(),
    audience: text().notNull(),
    bannerEndsAt: timestamptz().notNull(),
    // 쓴 운영자
    createdBy: uuid()
      .notNull()
      .references(() => profiles.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('notices_audience_check', inValues(t.audience, NOTICE_AUDIENCES)),
    check('notices_text_check', sql`btrim(${t.title}) <> '' and btrim(${t.body}) <> ''`),
    // 지금 보일 띠를 찾는다(끝나지 않은 공지 중 가장 최근)
    index('notices_banner_ends_at_idx').on(t.bannerEndsAt),
  ],
).enableRLS();
