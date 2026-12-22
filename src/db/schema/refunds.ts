// 환불·쿠폰·패널티·합의 후 취소 요청·옵션 환불 신청 테이블 (docs/schema-v1.md 5장, X-202, X-203, X-207, X-208, C-407, S-409, S-410, S-111 ③).

import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  check,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

// 합의 후 취소 사유는 화면에서도 쓰는 값이라 화면에서 가져올 수 있는 파일에 두고 여기서 가져온다(카탈로그 정책값과 같은 방식)
import { AGREED_CANCEL_REASONS } from '@/server/refunds/agreed-cancel-types';

import { customers, profiles } from './accounts';
import { orders, reservations } from './payments';
import { settlements } from './settlements';
import { shops } from './shops';
import { createdAt, inValues, timestamptz } from './types';

/**
 * 환불 사유: 고객 취소 / 원장님 귀책 / 자동 취소 / 운영자 예외 / 합의 후 취소(X-208, #320) / 예약 무효(A-108, #423) /
 * 하지 않은 옵션 돌려주기(S-111 ②, #659 12/6 승인, 0033. 원장님이 방문 처리 때 뺀 옵션 금액)
 */
export const REFUND_REASONS = [
  'customer_cancel',
  'owner_fault',
  'auto_cancel',
  'admin_exception',
  'agreed_cancel',
  'void',
  'option_skipped',
] as const;
export type RefundReason = (typeof REFUND_REASONS)[number];

/** 환불 기록 상태: 포트원을 부르기 전에 저장한 진행 중 / 끝남 */
export const REFUND_STATUSES = ['requested', 'done'] as const;
export type RefundStatus = (typeof REFUND_STATUSES)[number];

/** 적용한 위약금 구간: 24시간 이상(30%) / 6~24시간(50%) / 6시간 미만(100%) */
export const REFUND_BANDS_DB = ['over_24h', '6h_to_24h', 'under_6h'] as const;
export type RefundBand = (typeof REFUND_BANDS_DB)[number];

/** 쿠폰 발급 사유. 지금은 원장님 귀책 보상만 쓴다. 초대 쿠폰(C-701, P2)을 만들 때 값을 더한다 */
export const COUPON_REASONS = ['owner_fault_compensation'] as const;
export type CouponReason = (typeof COUPON_REASONS)[number];

/** 환불 기록 */
export const refunds = pgTable(
  'refunds',
  {
    id: uuid().primaryKey().defaultRandom(),
    orderId: uuid()
      .notNull()
      .references((): AnyPgColumn => orders.id),
    // 예약을 만들기 전에 결제를 취소하는 자동 취소(auto_cancel, C-406)에서는 비어 있다(#64)
    reservationId: uuid().references((): AnyPgColumn => reservations.id),
    reason: text().notNull(),
    status: text().notNull().default('done'),
    band: text(),
    // 적용한 위약금 비율(당시 값, %)
    penaltyRate: integer().notNull(),
    // 고객에게 돌려준 금액(실제 결제액 기준)
    refundAmount: integer().notNull(),
    // 남은 금액(위약금)
    penaltyAmount: integer().notNull(),
    pgCancellationId: text(),
    // 운영자 확인이 필요한 이유(포트원이 돌려준 금액이 계산과 다를 때). 비어 있으면 확인할 것 없음
    reviewReason: text(),
    // 진행 중(requested)에는 비어 있다
    processedAt: timestamptz(),
    // 운영자 처리일 때
    processedBy: uuid().references(() => profiles.id),
    // 옵션 환불 신청으로 돌려준 것이면 그 신청(S-111 ③, #844 12/13 승인, 0038). 방문 처리 때 뺀 옵션만 돌려준 것은 비어 있다
    optionRequestId: uuid().references((): AnyPgColumn => optionRefundRequests.id),
    createdAt: createdAt(),
  },
  (t) => [
    check('refunds_reason_check', inValues(t.reason, REFUND_REASONS)),
    check('refunds_status_check', inValues(t.status, REFUND_STATUSES)),
    check(
      'refunds_done_processed_check',
      sql`${t.status} <> 'done' or ${t.processedAt} is not null`,
    ),
    check('refunds_band_check', sql`${t.band} is null or ${inValues(t.band, REFUND_BANDS_DB)}`),
    // 한 예약에 취소 환불 기록(고객 취소·합의 후 취소·원장님 귀책 취소)은 하나만. 같은 순간 처리돼도 환불은 한 번(#320, #419)
    uniqueIndex('refunds_cancel_unique')
      .on(t.reservationId)
      .where(sql`${t.reason} in ('customer_cancel', 'agreed_cancel', 'owner_fault')`),
    // 무효 환불(A-108)은 예약 하나에 하나만. 고객 취소로 일부 돌려준 예약에도 남은 금액을 한 번 더 돌려줄 수 있어서 취소 환불과 따로 둔다(#423)
    uniqueIndex('refunds_void_unique')
      .on(t.reservationId)
      .where(sql`${t.reason} = 'void'`),
    // 신청 없이 방문 처리 때 뺀 옵션 돌려주기(S-111 ②)는 예약 하나에 하나만. 방문 처리는 한 번이라 뺀 옵션도 한 번에 정한다(#659)
    uniqueIndex('refunds_option_skipped_unique')
      .on(t.reservationId)
      .where(sql`${t.reason} = 'option_skipped' and ${t.optionRequestId} is null`),
    // 옵션 환불 신청으로 돌려주기(S-111 ③)는 신청 하나에 하나만(#844)
    uniqueIndex('refunds_option_request_unique')
      .on(t.optionRequestId)
      .where(sql`${t.optionRequestId} is not null`),
    // 신청으로 돌려준 것은 옵션 돌려주기 사유만
    check(
      'refunds_option_request_check',
      sql`${t.optionRequestId} is null or ${t.reason} = 'option_skipped'`,
    ),
    // 진행 중(requested) 환불은 예약 하나에 하나만. 무효와 취소(고객·합의 후·원장님 귀책)가 같은 순간 시작돼도 한쪽만 진행한다(#423)
    uniqueIndex('refunds_requested_unique')
      .on(t.reservationId)
      .where(sql`${t.status} = 'requested'`),
    // 정리 작업이 오래된 진행 중 기록을 찾을 때
    index('refunds_requested_created_at_idx')
      .on(t.createdAt)
      .where(sql`${t.status} = 'requested'`),
  ],
).enableRLS();

/** 쿠폰. 결제 1건에 1장, 비용은 투리가 부담한다 */
export const coupons = pgTable(
  'coupons',
  {
    id: uuid().primaryKey().defaultRandom(),
    customerId: uuid()
      .notNull()
      .references(() => customers.id),
    // 예: 3,000원(정책값)
    amount: integer().notNull(),
    reason: text().notNull(),
    // 원장님 귀책 보상일 때 원인 예약
    sourceReservationId: uuid().references((): AnyPgColumn => reservations.id),
    issuedAt: timestamptz().notNull(),
    // 받은 날부터 90일째(정책값) 되는 날의 한국 시간 23:59:59(couponExpiresAt, #931)
    expiresAt: timestamptz().notNull(),
    // 쓴 주문. 원장님 귀책 취소면 비워서 다시 쓸 수 있게 돌려준다
    usedOrderId: uuid().references((): AnyPgColumn => orders.id),
    usedAt: timestamptz(),
    // 고객이 탈퇴해서 없어진 시각(#154). 있으면 되살려도 쓸 수 없다. 운영자 쿠폰 칸에는 "탈퇴로 없어짐"
    forfeitedAt: timestamptz(),
  },
  (t) => [
    check('coupons_reason_check', inValues(t.reason, COUPON_REASONS)),
    // 안 쓴 쿠폰만 없어진다(#154)
    check('coupons_forfeited_check', sql`${t.forfeitedAt} is null or ${t.usedOrderId} is null`),
    index('coupons_customer_id_expires_at_idx').on(t.customerId, t.expiresAt),
    // 원장님 귀책 보상 쿠폰은 원인 예약 하나에 한 장. 처리를 다시 해도 두 장이 나가지 않게(#419)
    uniqueIndex('coupons_compensation_unique')
      .on(t.sourceReservationId)
      .where(sql`${t.reason} = 'owner_fault_compensation'`),
  ],
).enableRLS();

/** 원장님 귀책 취소 패널티. fully_collected_at이 비어 있으면 "남은 패널티" */
export const ownerPenalties = pgTable('owner_penalties', {
  id: uuid().primaryKey().defaultRandom(),
  shopId: uuid()
    .notNull()
    .references(() => shops.id),
  // 원인 예약
  reservationId: uuid()
    .notNull()
    .unique('owner_penalties_reservation_id_unique')
    .references((): AnyPgColumn => reservations.id),
  // 예: 5,000원(정책값)
  amount: integer().notNull(),
  // 지금까지 걷은 금액
  collectedAmount: integer().notNull().default(0),
  createdAt: createdAt(),
  fullyCollectedAt: timestamptz(),
}).enableRLS();

/** 패널티를 정산에서 뗀 기록 */
export const penaltyCollections = pgTable('penalty_collections', {
  id: uuid().primaryKey().defaultRandom(),
  penaltyId: uuid()
    .notNull()
    .references(() => ownerPenalties.id),
  settlementId: uuid()
    .notNull()
    .references(() => settlements.id),
  // 이번 정산에서 뗀 금액
  amount: integer().notNull(),
  createdAt: createdAt(),
}).enableRLS();

/**
 * 합의 후 취소 요청 상태: 손님 답 기다림 / 동의 / 거절 / 24시간 지남 /
 * 끝남(손님이 답하기 전에 직접 취소했거나 방문·노쇼 처리됨)
 */
export const AGREED_CANCEL_REQUEST_STATUSES = [
  'requested',
  'agreed',
  'declined',
  'expired',
  'closed',
] as const;
export type AgreedCancelRequestStatus = (typeof AGREED_CANCEL_REQUEST_STATUSES)[number];

/**
 * 합의 후 취소 요청 (S-410·C-506·X-208, #320, 11/8·11/10 결정). 원장님이 요청하고 손님이 24시간 안에 앱에서 동의하면 취소된다.
 * 답을 기다리는 요청은 한 예약에 하나이고, 거절·만료 뒤에는 다시 요청할 수 있다(횟수 제한 없음).
 * 샵별 합의 후 취소 횟수·사유는 이 표를 예약 → 매물 → 샵으로 이어서 센다
 */
export const agreedCancelRequests = pgTable(
  'agreed_cancel_requests',
  {
    id: uuid().primaryKey().defaultRandom(),
    reservationId: uuid()
      .notNull()
      .references((): AnyPgColumn => reservations.id),
    // 요청한 원장님
    requestedBy: uuid()
      .notNull()
      .references(() => profiles.id),
    reason: text().notNull(),
    // 기타일 때 내용(100자까지, 서버에서 확인)
    reasonText: text(),
    status: text().notNull(),
    requestedAt: timestamptz().notNull().defaultNow(),
    // 요청 + 24시간(정책값). 상태를 바꾸기 전이라도 이 시각이 지났으면 만료로 본다
    expiresAt: timestamptz().notNull(),
    // 동의·거절·만료·끝남을 기록한 시각
    respondedAt: timestamptz(),
  },
  (t) => [
    check('agreed_cancel_requests_reason_check', inValues(t.reason, AGREED_CANCEL_REASONS)),
    check(
      'agreed_cancel_requests_status_check',
      inValues(t.status, AGREED_CANCEL_REQUEST_STATUSES),
    ),
    check('agreed_cancel_requests_expires_check', sql`${t.expiresAt} > ${t.requestedAt}`),
    // 답을 기다리는 요청은 한 예약에 하나
    uniqueIndex('agreed_cancel_requests_pending_unique')
      .on(t.reservationId)
      .where(sql`${t.status} = 'requested'`),
    // 가장 최근 요청 읽기
    index('agreed_cancel_requests_reservation_id_requested_at_idx').on(
      t.reservationId,
      t.requestedAt,
    ),
    // 만료 처리 작업
    index('agreed_cancel_requests_pending_expires_at_idx')
      .on(t.expiresAt)
      .where(sql`${t.status} = 'requested'`),
  ],
).enableRLS();

/**
 * 옵션 환불 신청 상태(S-111 ③, #844 12/13 승인, 0038): 원장님 답 기다림 / 24시간 안에 답이 없어 운영자 확인 / 답함 /
 * 닫힘(예약이 무효·합의 후 취소처럼 다른 길로 끝나 답을 기다리던 신청을 같은 트랜잭션에서 닫는다. 답한 사람·옵션 결과는 비어 있다)
 */
export const OPTION_REFUND_REQUEST_STATUSES = [
  'pending',
  'admin_review',
  'answered',
  'closed',
] as const;
export type OptionRefundRequestStatus = (typeof OPTION_REFUND_REQUEST_STATUSES)[number];

/** 신청한 옵션의 결과: 돌려줌 / 거절. 비어 있으면 아직 답이 없다 */
export const OPTION_REFUND_ITEM_RESULTS = ['refunded', 'rejected'] as const;
export type OptionRefundItemResult = (typeof OPTION_REFUND_ITEM_RESULTS)[number];

/**
 * 받지 않은 옵션 환불 신청(S-111 ③, #825). 신청 하나가 한 줄이고, 신청한 옵션과 옵션마다의 결과는 option_refund_request_items에 둔다.
 * 손님은 예약에서 알 수 있어서 따로 두지 않는다. 손님이 고른 옵션인지, 이미 돌려준 옵션이 아닌지는 저장 함수가 본다.
 * 앱은 예약을 지우지 않는다. 시드·테스트 정리가 예약을 지울 때 신청도 같이 지워지게 ON DELETE CASCADE로 둔다
 */
export const optionRefundRequests = pgTable(
  'option_refund_requests',
  {
    id: uuid().primaryKey().defaultRandom(),
    reservationId: uuid()
      .notNull()
      .references((): AnyPgColumn => reservations.id, { onDelete: 'cascade' }),
    status: text().notNull().default('pending'),
    requestedAt: timestamptz().notNull().defaultNow(),
    // 원장님 답 기한(신청 + 24시간, 정책값). 넘기는 작업이 이 칸으로 찾는다
    answerDueAt: timestamptz().notNull(),
    // 운영자 확인으로 넘긴 시각. 비어 있으면 넘기지 않았다
    escalatedAt: timestamptz(),
    // 답한 시각과 답한 계정(원장님, 또는 대신 답한 운영자)
    answeredAt: timestamptz(),
    answeredBy: uuid().references(() => profiles.id),
    // 거절 사유. 거절한 옵션이 하나라도 있을 때만 채운다(길이는 저장 함수가 정책값으로 본다). 원장님이 쓴 글이라 탈퇴 정리에서 지우지 않는다
    rejectReason: text(),
  },
  (t) => [
    check(
      'option_refund_requests_status_check',
      inValues(t.status, OPTION_REFUND_REQUEST_STATUSES),
    ),
    check('option_refund_requests_due_check', sql`${t.answerDueAt} > ${t.requestedAt}`),
    // 답했으면 답한 시각·계정이 있고, 답하지 않았으면(기다림·운영자 확인·닫힘) 비어 있다
    check(
      'option_refund_requests_answered_check',
      sql`(${t.status} = 'answered') = (${t.answeredAt} is not null) and (${t.answeredAt} is null) = (${t.answeredBy} is null)`,
    ),
    // 운영자 확인이면 넘긴 시각이 있다
    check(
      'option_refund_requests_escalated_check',
      sql`${t.status} <> 'admin_review' or ${t.escalatedAt} is not null`,
    ),
    // 거절 사유는 답한 신청에만, 빈 글자 없이
    check(
      'option_refund_requests_reject_reason_check',
      sql`${t.rejectReason} is null or (${t.status} = 'answered' and btrim(${t.rejectReason}) <> '')`,
    ),
    // 답을 기다리는 신청은 예약 하나에 하나
    uniqueIndex('option_refund_requests_open_unique')
      .on(t.reservationId)
      .where(sql`${t.status} in ('pending', 'admin_review')`),
    // 예약의 가장 최근 신청 읽기(getOptionRefundStatus·getOptionRefundRequest)
    index('option_refund_requests_reservation_id_requested_at_idx').on(
      t.reservationId,
      t.requestedAt,
    ),
    // 24시간이 지난 신청을 운영자 확인으로 넘기는 작업
    index('option_refund_requests_pending_due_idx')
      .on(t.answerDueAt)
      .where(sql`${t.status} = 'pending'`),
    // 운영자 확인 목록
    index('option_refund_requests_admin_review_idx')
      .on(t.escalatedAt)
      .where(sql`${t.status} = 'admin_review'`),
  ],
).enableRLS();

/**
 * 신청한 옵션마다 한 줄(12/11 결정: 결과는 옵션마다 나뉜다). 옵션 id는 orders.extra_options의 id이고,
 * 이름·금액은 주문에 이미 복사돼 있어서 다시 복사하지 않는다. 신청이 지워지면 같이 지워진다
 */
export const optionRefundRequestItems = pgTable(
  'option_refund_request_items',
  {
    requestId: uuid()
      .notNull()
      .references(() => optionRefundRequests.id, { onDelete: 'cascade' }),
    optionId: text().notNull(),
    result: text(),
  },
  (t) => [
    primaryKey({ name: 'option_refund_request_items_pkey', columns: [t.requestId, t.optionId] }),
    check(
      'option_refund_request_items_result_check',
      sql`${t.result} is null or ${inValues(t.result, OPTION_REFUND_ITEM_RESULTS)}`,
    ),
  ],
).enableRLS();
