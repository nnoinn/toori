// 손님 의견 테이블: 신고(C-311·A-111)와 이용 만족도 별점(C-508) (docs/schema-v1.md 8장, #616, 11/27 제안·11/29 nnoinn 승인).

import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

import { customers, profiles } from './accounts';
import { reservations } from './payments';
import { shops } from './shops';
import { slots, slotWindows } from './slots';
import { createdAt, inValues, timestamptz } from './types';

/**
 * 신고 사유: 가짜·과장 정보 / 정가 부풀리기 의심 / 불쾌한 내용 / 안내 없는 추가 요금(S-111, #659·#663) / 기타(메모 필수)
 */
export const REPORT_REASONS = [
  'fake_info',
  'price_inflation',
  'offensive',
  'undisclosed_extra_charge',
  'other',
] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

/** 신고 처리 상태: 확인 중 / 조치함 / 문제 없음 (A-111) */
export const REPORT_STATUSES = ['open', 'actioned', 'dismissed'] as const;
export type ReportStatus = (typeof REPORT_STATUSES)[number];

/**
 * 신고 (C-311·A-111). 매물 신고는 slot_id나 window_id 중 하나를, 샵 신고는 둘 다 비운다. shop_id는 늘 채워서 샵별로 모아 본다.
 * 같은 고객은 같은 대상(매물·시간대·샵)을 한 번만 신고한다(처리된 뒤에도, 명세 🟡).
 * 운영자 목록은 대상별로 묶고, 처리하면 그 대상의 확인 중 신고를 모두 같은 상태로 바꾸고 admin_actions에 남긴다.
 * 고객이 탈퇴해도 남긴다(그 샵의 운영 기록)
 */
export const reports = pgTable(
  'reports',
  {
    id: uuid().primaryKey().defaultRandom(),
    // 신고한 고객
    customerId: uuid()
      .notNull()
      .references(() => customers.id),
    shopId: uuid()
      .notNull()
      .references(() => shops.id),
    // 한 시술 매물 신고
    slotId: uuid().references(() => slots.id),
    // 시간대 매물 신고
    windowId: uuid().references(() => slotWindows.id),
    reason: text().notNull(),
    // 기타는 꼭 적는다. 길이는 저장 함수가 정책 값으로 본다
    memo: text(),
    status: text().notNull().default('open'),
    // 처리한 운영자와 때. 확인 중이면 비어 있다
    handledBy: uuid().references(() => profiles.id),
    handledAt: timestamptz(),
    createdAt: createdAt(),
  },
  (t) => [
    check('reports_reason_check', inValues(t.reason, REPORT_REASONS)),
    check('reports_status_check', inValues(t.status, REPORT_STATUSES)),
    check('reports_target_check', sql`${t.slotId} is null or ${t.windowId} is null`),
    check(
      'reports_memo_check',
      sql`${t.reason} <> 'other' or (${t.memo} is not null and btrim(${t.memo}) <> '')`,
    ),
    // 확인 중이면 처리 칸이 비고, 처리했으면 둘 다 찬다
    check(
      'reports_handled_check',
      sql`(${t.status} = 'open') = (${t.handledAt} is null) and (${t.handledAt} is null) = (${t.handledBy} is null)`,
    ),
    uniqueIndex('reports_customer_slot_unique')
      .on(t.customerId, t.slotId)
      .where(sql`${t.slotId} is not null`),
    uniqueIndex('reports_customer_window_unique')
      .on(t.customerId, t.windowId)
      .where(sql`${t.windowId} is not null`),
    uniqueIndex('reports_customer_shop_unique')
      .on(t.customerId, t.shopId)
      .where(sql`${t.slotId} is null and ${t.windowId} is null`),
    // 운영자 신고 목록(상태별 최근 순)과 샵별 모아 보기
    index('reports_status_created_at_idx').on(t.status, t.createdAt),
    index('reports_shop_id_idx').on(t.shopId),
  ],
).enableRLS();

/**
 * 이용 만족도 별점 (C-508). 예약 하나에 하나(1~5, 1개 단위). 운영자만 본다(A-106, 운영자 샵 상세).
 * 끝나는 시각부터 7일(정책 값) 안에만 남기고 취소된 예약에는 남기지 않는다(저장 함수가 본다). 7일 안에는 점수를 고칠 수 있다(12/2).
 * 나중에 노쇼로 처리된 예약의 별점은 지우지 않고 지표에서 뺀다. 고객이 탈퇴해도 남긴다
 */
export const reservationRatings = pgTable(
  'reservation_ratings',
  {
    reservationId: uuid()
      .primaryKey()
      .references(() => reservations.id),
    score: integer().notNull(),
    createdAt: createdAt(),
  },
  (t) => [check('reservation_ratings_score_check', sql`${t.score} between 1 and 5`)],
).enableRLS();
