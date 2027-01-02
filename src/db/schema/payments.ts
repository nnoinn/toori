// 결제·예약 테이블 (docs/schema-v1.md 4장, X-201, X-204, C-404~C-406, S-405).
// 주문 상태를 단계별로 남겨서, 결제는 됐는데 저장이 실패한 경우를 찾아 복구할 수 있게 한다(C-406).

import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  boolean,
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  uuid,
} from 'drizzle-orm/pg-core';

import { customers, profiles } from './accounts';
import { FEE_GRADES } from './fee-grades';
import { coupons } from './refunds';
import { type ExtraOption, extraOptionsCheck } from './shops';
import { slots } from './slots';
import { createdAt, inValues, timestamptz, updatedAt } from './types';

/** 주문 상태: 결제 대기 / 결제 확인 / 예약 확정 / 실패 / 자동 취소 */
export const ORDER_STATUSES = ['pending', 'paid', 'confirmed', 'failed', 'auto_cancelled'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

/** 예약 상태: 예정 / 취소 / 이용 완료 */
export const RESERVATION_STATUSES = ['confirmed', 'cancelled', 'completed'] as const;
export type ReservationStatus = (typeof RESERVATION_STATUSES)[number];

/** 방문 결과(S-405). 노쇼는 매물 상태가 아니라 예약에 기록한다 */
export const VISIT_RESULTS = ['visited', 'no_show'] as const;
export type VisitResult = (typeof VISIT_RESULTS)[number];

/** 취소한 쪽: 고객 / 원장님 귀책 / 자동 / 운영자 / 합의 후 취소(X-208, #320) */
export const CANCEL_ACTORS = ['customer', 'owner_fault', 'system', 'admin', 'agreed'] as const;
export type CancelActor = (typeof CANCEL_ACTORS)[number];

/** 주문(결제 한 건). 한 매물에 실패한 주문이 여러 개 있을 수 있다 */
export const orders = pgTable(
  'orders',
  {
    id: uuid().primaryKey().defaultRandom(),
    // 포트원에 넘기는 우리 결제 번호
    paymentId: text().notNull().unique('orders_payment_id_unique'),
    slotId: uuid()
      .notNull()
      .references(() => slots.id),
    customerId: uuid()
      .notNull()
      .references(() => customers.id),
    // 매물 할인가(당시 값)
    salePrice: integer().notNull(),
    // 손님이 고른 추가 요금 옵션(S-111 ②, #659 12/6 승인, 0033). 결제를 시작할 때 매물(slots.extra_options)의 줄을 그대로 복사해서,
    // 나중에 원장님이 메뉴·매물을 고쳐도 그대로다. 없으면 빈 목록. 이 칸 전에 만든 주문도 빈 목록이다
    extraOptions: jsonb()
      .$type<ExtraOption[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    // 고른 옵션 금액 합(할인 없는 정가). 예약 금액 = 할인가 + 옵션 금액
    optionsAmount: integer().notNull().default(0),
    couponId: uuid().references((): AnyPgColumn => coupons.id),
    // 쿠폰으로 뺀 금액(예약 금액까지만)
    couponAmount: integer().notNull().default(0),
    // 실제 결제액 = 예약 금액(할인가 + 옵션 금액) − 쿠폰. 포트원 검증 기준
    amount: integer().notNull(),
    // 결제 버튼 위 환불 규정 필수 동의(C-402). 환불 분쟁 때 증거로 쓴다
    refundPolicyVersion: text().notNull(),
    refundPolicyAgreedAt: timestamptz().notNull(),
    // 결제 버튼 위 예약자 정보 제공 필수 동의(C-402, 동의 문구 3-1장, 10/28 결정). W11 전 주문(시드·테스트)은 비어 있다
    bookerInfoVersion: text(),
    bookerInfoAgreedAt: timestamptz(),
    // 손님이 결제를 시작할 때 적은 예약자(#1248 12/31 nnoinn 승인, 0050). 안 바꿨으면 그때의 계정 이름·연락처다. 계정의 값을 나중에 바꿔도 그대로다.
    // 결제창을 닫은 뒤 웹훅이나 정리 작업이 확정할 수 있어서 예약이 아니라 주문에 둔다(고른 옵션과 같다). 예약한 샵에는 이 값을 준다.
    // 비어 있으면 이 칸을 채우기 전에 만든 주문이라 계정의 값을 보여 준다. 탈퇴하고 30일 뒤 정리에서 같이 지운다
    bookerName: text(),
    bookerPhone: text(),
    status: text().notNull(),
    // 포트원에서 받은 결제 상태
    pgStatus: text(),
    payMethod: text(),
    paidAt: timestamptz(),
    failureCode: text(),
    failureMessage: text(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('orders_status_check', inValues(t.status, ORDER_STATUSES)),
    check('orders_extra_options_check', extraOptionsCheck(t.extraOptions)),
    check('orders_options_amount_check', sql`${t.optionsAmount} >= 0`),
    // 화면과 샵에 빈 이름으로 보이지 않게 한다. 길이와 글자는 서버 함수가 본다(customerNameSchema)
    check('orders_booker_name_check', sql`${t.bookerName} is null or btrim(${t.bookerName}) <> ''`),
    // 연락처만 있는 예약자는 없다. 이름만 있는 것은 탈퇴 정리에서 연락처를 지운 뒤다
    check('orders_booker_check', sql`${t.bookerPhone} is null or ${t.bookerName} is not null`),
    index('orders_customer_id_idx').on(t.customerId),
    index('orders_status_idx').on(t.status),
  ],
).enableRLS();

/** 예약. 매물 하나에 예약 하나(취소되면 재등록은 새 매물) */
export const reservations = pgTable(
  'reservations',
  {
    id: uuid().primaryKey().defaultRandom(),
    // 예약번호: 숫자 12자리(하이픈 없이 저장, #262). 코드에서 만든다(DB check 없음, #64). 11/6 전에 만든 번호는 영문 대문자+숫자 8자리
    code: text().notNull().unique('reservations_code_unique'),
    slotId: uuid()
      .notNull()
      .unique('reservations_slot_id_unique')
      .references(() => slots.id),
    orderId: uuid()
      .notNull()
      .unique('reservations_order_id_unique')
      .references(() => orders.id),
    customerId: uuid()
      .notNull()
      .references(() => customers.id),
    status: text().notNull(),
    visitResult: text(),
    // 서비스 시작 이후에만 기록할 수 있다
    visitRecordedAt: timestamptz(),
    visitRecordedBy: uuid().references(() => profiles.id),
    cancelledAt: timestamptz(),
    cancelActor: text(),
    cancelReason: text(),
    // 취소할 때 시작까지 남은 시간. 원장님 귀책 취소 제재 기준을 정할 데이터
    hoursBeforeStartAtCancel: numeric({ mode: 'number' }),
    // 운영자가 예약을 무효로 한 시각(A-108, #423). 비어 있으면 무효 아님. 화면이 "무효"로 보여 주고 정산은 기준 금액 0으로 뺀다.
    // 돌려줄 돈이 없어도(이미 다 돌려줬거나 쿠폰으로 0원 결제) 무효 기록은 이 칸으로 남는다
    voidedAt: timestamptz(),
    // 같은 시간 예약으로 같이 마감된 매물을 다시 연 시각(S-110, #615, 11/29). 손님 취소면 취소할 때 저절로 채운다.
    // 원장님 사정 취소(운영자가 대신 처리한 것 포함)면 원장님이 [다시 열기]를 누를 때 채우고, 빈 동안(시작 전까지)은 같이 마감된 매물을 열지 않고
    // 시간대의 그 시간도 그 디자이너에게 막힌 시간으로 본다. 다시 열 것이 없었어도 채운다(두 번 열지 않게)
    sameTimeReopenedAt: timestamptz(),
    // 끝날 즈음 별점 모달을 띄운 시각(C-508, #720 12/4 승인, 0031). 예약마다 한 번만 띄운다(기기가 바뀌어도). 비면 아직 띄우지 않음
    ratingPromptShownAt: timestamptz(),
    // 결제 확정 때 그 샵 첫 예약인지(X-209, #720 12/6 승인, 0033). X-104와 같은 기준(같은 로그인 또는 같은 identity_hash가
    // 그 샵에 확정·완료 예약이 없음)이다. 일반 등급의 플랫폼 수수료 5%p 가산(꺼 둠)에 쓴다. 비어 있으면 이 칸 전에 만든 예약(가산하지 않음)
    newCustomer: boolean(),
    // 결제 확정 때 그 샵의 수수료 등급과 플랫폼 수수료율(%)(X-210, #1202 12/31 승인, 0049). 정산은 이 비율을 쓰고, 그 뒤 등급이 바뀌어도 그대로다.
    // 일반은 비율이 할인율마다 다르고 표가 바뀔 수도 있어서 둘 다 남긴다. 둘은 같이 있거나 같이 비고, 비어 있으면 이 칸 전에 만든 예약(0%)
    feeGrade: text(),
    platformFeeRate: integer(),
    // 손님에게 돌려준 옵션 id 전부(고른 옵션 중). 원장님이 방문 처리할 때 하지 않았다고 뺀 옵션(S-111 ②, #659 12/6 승인, 0033)과
    // 옵션 환불 신청으로 돌려준 옵션(S-111 ③, #844 12/13 승인, 0038, 돌려줄 때 더한다). 없으면 빈 목록.
    // 고른 옵션 id인지, 겹치지 않는지는 방문 처리·신청 답 함수가 본다
    skippedOptionIds: text()
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    // 돌려준 옵션 금액 합. 돌려줄 금액과 정산 기준 금액이 이 값을 쓴다
    skippedOptionsAmount: integer().notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [
    check('reservations_status_check', inValues(t.status, RESERVATION_STATUSES)),
    check(
      'reservations_visit_result_check',
      sql`${t.visitResult} is null or ${inValues(t.visitResult, VISIT_RESULTS)}`,
    ),
    check(
      'reservations_cancel_actor_check',
      sql`${t.cancelActor} is null or ${inValues(t.cancelActor, CANCEL_ACTORS)}`,
    ),
    check(
      'reservations_fee_grade_check',
      sql`${t.feeGrade} is null or ${inValues(t.feeGrade, FEE_GRADES)}`,
    ),
    check(
      'reservations_platform_fee_rate_check',
      sql`${t.platformFeeRate} is null or ${t.platformFeeRate} between 0 and 100`,
    ),
    check('reservations_fee_check', sql`(${t.feeGrade} is null) = (${t.platformFeeRate} is null)`),
    check('reservations_skipped_options_amount_check', sql`${t.skippedOptionsAmount} >= 0`),
    // 뺀 옵션 id와 금액은 같이 비거나 같이 찬다(옵션은 100원 이상이라 뺐으면 금액이 0보다 크다)
    check(
      'reservations_skipped_options_check',
      sql`(cardinality(${t.skippedOptionIds}) = 0) = (${t.skippedOptionsAmount} = 0)`,
    ),
    // 옵션은 방문으로 처리할 때만 뺀다(🟡 노쇼에는 뺄 수 없다). 방문 결과가 비어 있으면 null이라 check가 통과하지 않게 is not distinct from을 쓴다
    check(
      'reservations_skipped_options_visited_check',
      sql`cardinality(${t.skippedOptionIds}) = 0 or ${t.visitResult} is not distinct from 'visited'`,
    ),
    index('reservations_customer_id_idx').on(t.customerId),
    index('reservations_status_idx').on(t.status),
  ],
).enableRLS();

/** 포트원 웹훅 수신 기록. 같은 웹훅이 여러 번 와도 한 번만 처리한다(X-204) */
export const webhookEvents = pgTable('webhook_events', {
  id: uuid().primaryKey().defaultRandom(),
  webhookId: text().notNull().unique('webhook_events_webhook_id_unique'),
  type: text().notNull(),
  payload: jsonb().notNull(),
  receivedAt: timestamptz().notNull().defaultNow(),
  processedAt: timestamptz(),
  result: text(),
}).enableRLS();
