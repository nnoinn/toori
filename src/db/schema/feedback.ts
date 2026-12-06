// 손님 의견 테이블: 신고(C-311·A-111)와 이용 만족도 별점(C-508) (docs/schema-v1.md 8장, #616, 11/27 제안·11/29 nnoinn 승인),
// 문의하기(C-109·S-413·A-116, #702 12/2 nnoinn 승인).

import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

import { customers, owners, profiles } from './accounts';
import { reservations } from './payments';
import { shops } from './shops';
import { slots, slotWindows } from './slots';
import { createdAt, inValues, timestamptz, updatedAt } from './types';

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
    // 마지막으로 고친 때(7일 안 고치기, #720 12/4 승인, 0031). 처음 남길 때는 created_at과 같다
    updatedAt: updatedAt(),
  },
  (t) => [check('reservation_ratings_score_check', sql`${t.score} between 1 and 5`)],
).enableRLS();

/** 고객 문의 유형(C-109): 이용 방법 / 예약·결제·환불 / 오류 신고 / 의견·제안 / 기타 */
export const INQUIRY_CUSTOMER_CATEGORIES = [
  'how_to',
  'booking_payment',
  'bug',
  'feedback',
  'other',
] as const;
/** 원장님 문의 유형(S-413): 입점·가입 / 매물 등록 / 예약·정산 / 오류 신고 / 의견·제안 / 기타 */
export const INQUIRY_OWNER_CATEGORIES = [
  'onboarding',
  'listing',
  'booking_settlement',
  'bug',
  'feedback',
  'other',
] as const;
export type InquiryCategory =
  (typeof INQUIRY_CUSTOMER_CATEGORIES)[number] | (typeof INQUIRY_OWNER_CATEGORIES)[number];

/** 문의 상태: 접수됨 / 답변 완료 (A-116) */
export const INQUIRY_STATUSES = ['open', 'answered'] as const;
export type InquiryStatus = (typeof INQUIRY_STATUSES)[number];

/**
 * 문의하기 (C-109 고객·S-413 원장님·A-116 운영자 답변, #702 12/2 nnoinn 승인, 0030).
 * - 보낸 계정은 customer_id·owner_id 중 하나만 채운다(둘 다 진짜 외래 키). 유형은 그 계정 종류의 목록 안에서만
 * - 내용 길이(2,000자)와 사진 장수(3장)는 신고 메모처럼 저장 함수가 정책 값으로 본다. DB는 공백만 있는 내용을 막는다(btrim, 신고 메모와 같다.
 *   줄바꿈·탭만 있는 내용은 저장 함수가 앞뒤 빈칸을 빼고 본다)
 * - 사진은 비공개 버킷 inquiry-photos 안의 경로(customers/{고객 id}/…, owners/{원장님 id}/…)다. 그 계정 폴더인지·파일이 있는지는 저장 함수가 본다
 * - 🟡 답변은 한 번만(고치거나 더하지 않는다, 더 물을 것은 새 문의로). 접수됨이면 답변·답변한 운영자·답변 시각이 모두 비고, 답변 완료면 모두 찬다
 * - 보관 3년: 답변 시각(없으면 받은 시각)부터 센다. 매일 예약 작업이 사진을 먼저 지우고 줄을 지운다. 탈퇴해도 계정 줄이 남아 문의는 보관 기간 동안 그대로다
 */
export const inquiries = pgTable(
  'inquiries',
  {
    id: uuid().primaryKey().defaultRandom(),
    // 고객이 보낸 문의. 원장님 문의면 비어 있다
    customerId: uuid().references(() => customers.id),
    // 원장님이 보낸 문의. 고객 문의면 비어 있다
    ownerId: uuid().references(() => owners.id),
    category: text().notNull(),
    body: text().notNull(),
    // 비공개 버킷 안의 사진 경로. 없으면 빈 목록
    photoPaths: text()
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    // 관련 예약(선택). 고객은 본인 예약, 원장님은 본인 샵 예약만 붙인다(저장 함수가 본다)
    reservationId: uuid().references(() => reservations.id),
    status: text().notNull().default('open'),
    // 운영자 답변과 답변한 운영자·시각. 접수됨이면 비어 있다
    answer: text(),
    answeredBy: uuid().references(() => profiles.id),
    answeredAt: timestamptz(),
    createdAt: createdAt(),
  },
  (t) => [
    check('inquiries_sender_check', sql`num_nonnulls(${t.customerId}, ${t.ownerId}) = 1`),
    // 유형은 채워진 계정 종류의 목록 안에서만. 보낸 계정이 하나인지는 sender_check가 따로 본다(check마다 한 가지만 본다)
    check(
      'inquiries_category_check',
      sql`(${t.customerId} is null or ${inValues(t.category, INQUIRY_CUSTOMER_CATEGORIES)}) and (${t.ownerId} is null or ${inValues(t.category, INQUIRY_OWNER_CATEGORIES)})`,
    ),
    check('inquiries_body_check', sql`btrim(${t.body}) <> ''`),
    check('inquiries_status_check', inValues(t.status, INQUIRY_STATUSES)),
    // 접수됨이면 답변 칸이 모두 비고, 답변 완료면 모두 찬다. 답변도 빈칸만은 막는다
    check(
      'inquiries_answered_check',
      sql`(${t.status} = 'open') = (${t.answeredAt} is null) and (${t.answeredAt} is null) = (${t.answeredBy} is null) and (${t.answeredAt} is null) = (${t.answer} is null)`,
    ),
    check('inquiries_answer_check', sql`${t.answer} is null or btrim(${t.answer}) <> ''`),
    // 운영자 목록(상태별 최근 순)
    index('inquiries_status_created_at_idx').on(t.status, t.createdAt),
    // 내 문의(고객·원장님 각각)
    index('inquiries_customer_id_created_at_idx')
      .on(t.customerId, t.createdAt)
      .where(sql`${t.customerId} is not null`),
    index('inquiries_owner_id_created_at_idx')
      .on(t.ownerId, t.createdAt)
      .where(sql`${t.ownerId} is not null`),
  ],
).enableRLS();
