// 매물 테이블 (docs/schema-v1.md 3장, X-301, X-302, X-304, S-201~S-209).
// DB에는 일이 일어날 때만 상태를 바꿔 저장하고, 시간이 지나서 바뀌는 상태는 조회할 때 계산한다
// (정민석 src/features/slot-status/, 연결 #16, #57).
// 같은 샵의 시간 겹침을 막는 EXCLUDE 제약(S-209)은 Drizzle로 표현할 수 없어서 마이그레이션 SQL에 직접 쓴다.
// 시간대 매물(slot_windows, #308)끼리의 겹침과 시간대·한 시술 매물 사이의 겹침도 마이그레이션 0011의 SQL(EXCLUDE·트리거)이 막는다.

import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { ADMIN_CLOSE_CODES } from '@/server/policy/admin-notice';
import { SERVICE_TYPE_KEYS } from '@/server/policy/catalog';

import { customers, profiles } from './accounts';
import { designers, type ExtraOption, extraOptionsCheck, menus, shops } from './shops';
import {
  createdAt,
  designerNameCheck,
  designerPairCheck,
  inValues,
  timestamptz,
  updatedAt,
} from './types';

/** 매물의 저장 상태. 화면 상태 6개(게시예정·게시중·예약됨·마감·취소·완료)와 같은 이름을 쓴다 */
export const SLOT_STATUSES = [
  'scheduled',
  'published',
  'reserved',
  'closed',
  'cancelled',
  'completed',
] as const;
export type SlotStatus = (typeof SLOT_STATUSES)[number];

/**
 * 마감 사유: 다른 곳 예약 / 잘못 올림 / 기타(원장님이 직접 고름, S-206) /
 * 결제 없이 홀딩 끝남(손님이 시간대 안에 만든 칸을 결제 없이 비움, #308 ④ 11/11. 원장님 목록·통계에서는 뺀다) /
 * 운영자 마감(운영자가 문제 매물을 강제 마감, #373 ④ #433. 운영자가 쓴 사유는 admin_actions slot.force_close에, 원장님에게 보여 줄
 * 사유 코드는 admin_close_code에 남는다, #489) /
 * 계정 탈퇴로 일괄 마감(원장님이 탈퇴할 때 판매 전 매물·시간대를 한꺼번에 마감, #154. 원장님이 고르는 사유가 아니다) /
 * 같은 시간 예약(S-110, #615): 같은 묶음(같은 디자이너나 '정하지 않음' 매물)의 다른 매물이 예약돼서 저절로 마감했다. 원장님이 고르는 사유가 아니고,
 * 그 예약이 손님 취소로 끝나면 저절로, 원장님 사정 취소로 끝나면 원장님이 [다시 열기]를 눌러야 다시 열린다. 판매율 분모에서 뺀다(A-106) /
 * 디자이너 숨김(S-414, #793, 0039): 디자이너를 숨기면서 [모두 마감]을 골라 그 디자이너의 판매 전 매물을 한꺼번에 마감했다. 원장님이 고르는 사유가 아니다
 */
export const SLOT_CLOSE_REASONS = [
  'other_channel',
  'mistake',
  'other',
  'hold_released',
  'admin',
  'account_withdrawal',
  'same_time_booked',
  'designer_hidden',
] as const;
export type SlotCloseReason = (typeof SLOT_CLOSE_REASONS)[number];

/** 시간대 매물의 저장 상태: 게시예정·게시중·마감(#308). 시간이 지나서 마감되는 것은 매물처럼 조회할 때 계산한다 */
export const SLOT_WINDOW_STATUSES = ['scheduled', 'published', 'closed'] as const;
export type SlotWindowStatus = (typeof SLOT_WINDOW_STATUSES)[number];

/**
 * 시간대 매물 (S-201 두 번째 방식, #308, 11/10·11/11 결정). 원장님이 켠 칸이 이어진 묶음 하나가 한 줄이다.
 * 고객이 [예약하기]를 누르면 고른 서비스·시작 시각으로 매물(slots) 한 칸을 만들어 홀딩한다(slots.window_id).
 * 나중에 한 시술 매물을 시간대로 합칠 수 있게, 서비스 하나에 시간대 길이 = 소요 시간인 경우도 담는다(서비스 개수 조건이 없다)
 */
export const slotWindows = pgTable(
  'slot_windows',
  {
    id: uuid().primaryKey().defaultRandom(),
    shopId: uuid()
      .notNull()
      .references(() => shops.id),
    startAt: timestamptz().notNull(),
    endAt: timestamptz().notNull(),
    // 게시 시각. 시간대 시작 48시간 전보다 이르면 그때까지 '게시예정'(매물과 같다)
    publishAt: timestamptz().notNull(),
    status: text().notNull(),
    // 시간대 전체에 켠다(안에서 만든 매물도 같은 값)
    newCustomerOnly: boolean().notNull().default(false),
    // 원장님 직접 마감(S-206과 같은 사유)
    closedAt: timestamptz(),
    closeReason: text(),
    // 운영자 마감(close_reason admin)일 때 원장님에게 보여 줄 사유 코드(#489, 정책 ADMIN_CLOSE_CODES). 0021 전 운영자 마감은 other
    adminCloseCode: text(),
    createdBy: uuid()
      .notNull()
      .references(() => profiles.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('slot_windows_status_check', inValues(t.status, SLOT_WINDOW_STATUSES)),
    check('slot_windows_time_order_check', sql`${t.endAt} > ${t.startAt}`),
    check(
      'slot_windows_close_reason_check',
      sql`${t.closeReason} is null or ${inValues(t.closeReason, SLOT_CLOSE_REASONS)}`,
    ),
    // 운영자 마감일 때만, 그때는 꼭 사유 코드를 채운다
    check(
      'slot_windows_admin_close_code_check',
      sql`(${t.closeReason} is not distinct from 'admin') = (${t.adminCloseCode} is not null) and (${t.adminCloseCode} is null or ${inValues(t.adminCloseCode, ADMIN_CLOSE_CODES)})`,
    ),
    index('slot_windows_shop_id_start_at_idx').on(t.shopId, t.startAt),
    index('slot_windows_status_start_at_idx').on(t.status, t.startAt),
    index('slot_windows_publish_at_idx').on(t.publishAt),
  ],
).enableRLS();

/** 매물 */
export const slots = pgTable(
  'slots',
  {
    id: uuid().primaryKey().defaultRandom(),
    shopId: uuid()
      .notNull()
      .references(() => shops.id),
    menuId: uuid()
      .notNull()
      .references(() => menus.id),
    // 아래 메뉴 정보는 등록 당시 값(메뉴를 고쳐도 매물은 그대로)
    serviceType: text().notNull(),
    menuName: text().notNull(),
    menuDescription: text(),
    // 디자이너 이름(S-110, #615). 올릴 때 메뉴 값을 복사한다. 시간대 안에서 손님이 만든 칸은 고른 서비스 줄(slot_window_menus)의 값이다
    designerName: text(),
    // 디자이너(S-414, #793, 0035). 비어 있으면 '정하지 않음'. 같은 샵 디자이너만 가리킨다(slots_shop_designer_fk).
    // 같은 시간 묶음은 이 값으로 판단하고(0039), 이름(designer_name)은 올릴 때 이름을 남기는 칸이다. 올릴 때 메뉴에서 둘을 같이 복사한다(연결 33)
    designerId: uuid(),
    // 추가 요금 옵션(S-111, #659). 올릴 때 메뉴 값을 그대로 복사한다(시간대 안 칸은 고른 서비스 줄의 값). 없으면 빈 목록
    extraOptions: jsonb()
      .$type<ExtraOption[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    listPrice: integer().notNull(),
    durationMinutes: integer().notNull(),
    // 10/20/30/40/50 중 하나(정책값). DB는 10~50만 확인한다
    discountRate: integer().notNull(),
    // 할인가 = 정가 × (1 − 할인율) 그대로, 원 미만 버림. 서버가 계산해서 저장(정렬·필터용)
    salePrice: integer().notNull(),
    newCustomerOnly: boolean().notNull().default(false),
    startAt: timestamptz().notNull(),
    // 시작 + 소요 시간
    endAt: timestamptz().notNull(),
    // 게시 시각. 시작 48시간 전보다 이르면 그때까지 '게시예정'
    publishAt: timestamptz().notNull(),
    status: text().notNull(),
    // 10분 홀딩(C-404): 홀딩한 고객과 만료 시각. 만료된 홀딩은 시각 비교로 무시한다
    holdCustomerId: uuid().references(() => customers.id),
    holdExpiresAt: timestamptz(),
    // 원장님 직접 마감(S-206)
    closedAt: timestamptz(),
    closeReason: text(),
    // 운영자 마감(close_reason admin)일 때 원장님에게 보여 줄 사유 코드(#489, 정책 ADMIN_CLOSE_CODES). 0021 전 운영자 마감은 other
    adminCloseCode: text(),
    // 같은 시간 예약으로 마감됐다가 다시 열린 마지막 시각(S-110 다시 열기, #750 12/11 nnoinn 승인, 0036).
    // 조건 알림(C-604)은 게시 시각과 이 시각 중 늦은 것을 게시 시각처럼 본다
    reopenedAt: timestamptz(),
    // 재등록(S-408)으로 만든 매물이면 원래 매물
    relistedFromSlotId: uuid().references((): AnyPgColumn => slots.id),
    // 시간대 매물 안에서 고객이 [예약하기]로 만든 매물이면 그 시간대(#308). 한 시술 매물은 비어 있다
    windowId: uuid().references(() => slotWindows.id),
    createdBy: uuid()
      .notNull()
      .references(() => profiles.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('slots_status_check', inValues(t.status, SLOT_STATUSES)),
    check('slots_service_type_check', inValues(t.serviceType, SERVICE_TYPE_KEYS)),
    check('slots_discount_rate_check', sql`${t.discountRate} between 10 and 50`),
    check('slots_designer_name_check', designerNameCheck(t.designerName)),
    check('slots_designer_pair_check', designerPairCheck(t.designerName, t.designerId)),
    check('slots_extra_options_check', extraOptionsCheck(t.extraOptions)),
    foreignKey({
      name: 'slots_shop_designer_fk',
      columns: [t.shopId, t.designerId],
      foreignColumns: [designers.shopId, designers.id],
    }),
    check('slots_time_order_check', sql`${t.endAt} > ${t.startAt}`),
    check(
      'slots_close_reason_check',
      sql`${t.closeReason} is null or ${inValues(t.closeReason, SLOT_CLOSE_REASONS)}`,
    ),
    // 운영자 마감일 때만, 그때는 꼭 사유 코드를 채운다
    check(
      'slots_admin_close_code_check',
      sql`(${t.closeReason} is not distinct from 'admin') = (${t.adminCloseCode} is not null) and (${t.adminCloseCode} is null or ${inValues(t.adminCloseCode, ADMIN_CLOSE_CODES)})`,
    ),
    index('slots_status_start_at_idx').on(t.status, t.startAt),
    index('slots_shop_id_start_at_idx').on(t.shopId, t.startAt),
    index('slots_publish_at_idx').on(t.publishAt),
    index('slots_window_id_idx').on(t.windowId),
    // 같은 서비스·같은 시작 시각의 한 시술 매물은 판매 전·예약됨 중 하나만(S-110 🟡, #615 승인, 0028).
    // 시간대 안에서 손님이 만든 매물(window_id 있음)은 시간대 계산이 따로 본다
    uniqueIndex('slots_same_menu_start_unique')
      .on(t.menuId, t.startAt)
      .where(sql`${t.windowId} is null and ${t.status} in ('scheduled', 'published', 'reserved')`),
  ],
).enableRLS();

/** 홀딩이 끝난 이유: 결제 / 그만둠(탈퇴로 풀린 것 포함). 시간이 다 돼 끝난 것은 줄을 고치지 않고 expires_at으로 계산한다 */
export const SLOT_HOLD_END_REASONS = ['paid', 'released'] as const;
export type SlotHoldEndReason = (typeof SLOT_HOLD_END_REASONS)[number];

/**
 * 홀딩 기록(X-305, #720 12/6 승인, 0033). [예약하기] 전환율(A-106)을 재려고 홀딩마다 한 줄을 남긴다. 누가 했는지는 남기지 않는다.
 * 같은 손님이 같은 매물을 다시 누르면 그 홀딩을 그대로 돌려주고 줄을 더하지 않는다. 결제 확정·그만둠은 그 매물의
 * 가장 최근 끝나지 않은 줄을 채운다(한 매물에 살아 있는 홀딩은 하나). 지우지 않는다
 */
export const slotHoldLogs = pgTable(
  'slot_hold_logs',
  {
    id: uuid().primaryKey().defaultRandom(),
    // 홀딩한 매물. 시간대에서 고르면 그때 만든 칸
    slotId: uuid()
      .notNull()
      .references(() => slots.id),
    // 시간대에서 시작했으면 그 시간대
    windowId: uuid().references(() => slotWindows.id),
    startedAt: timestamptz().notNull(),
    // 그때의 홀딩 끝 시각(정책 10분이 바뀌어도 그때 값으로 센다)
    expiresAt: timestamptz().notNull(),
    // 결제·그만둠으로 끝난 때. 비어 있고 expires_at이 지났으면 시간이 다 돼 끝난 것
    endedAt: timestamptz(),
    endReason: text(),
  },
  (t) => [
    check(
      'slot_hold_logs_end_reason_check',
      sql`${t.endReason} is null or ${inValues(t.endReason, SLOT_HOLD_END_REASONS)}`,
    ),
    // 끝난 때와 이유는 같이 채우고 같이 비운다
    check('slot_hold_logs_ended_check', sql`(${t.endedAt} is null) = (${t.endReason} is null)`),
    check('slot_hold_logs_expires_check', sql`${t.expiresAt} > ${t.startedAt}`),
    // 기간별 세기
    index('slot_hold_logs_started_at_idx').on(t.startedAt),
    // 끝낼 줄 찾기
    index('slot_hold_logs_slot_id_started_at_idx').on(t.slotId, t.startedAt),
  ],
).enableRLS();

/**
 * 시간대 매물에 올린 서비스(#308). 서비스마다 할인율을 따로 둔다.
 * 메뉴 정보는 올릴 때 값을 저장한다(매물처럼 나중에 메뉴를 고쳐도 올린 값은 그대로)
 */
export const slotWindowMenus = pgTable(
  'slot_window_menus',
  {
    id: uuid().primaryKey().defaultRandom(),
    windowId: uuid()
      .notNull()
      .references(() => slotWindows.id),
    menuId: uuid()
      .notNull()
      .references(() => menus.id),
    serviceType: text().notNull(),
    menuName: text().notNull(),
    menuDescription: text(),
    // 디자이너 이름(S-110, #615, 11/29). 올릴 때 메뉴 값을 복사한다. 시간대 하나에 여러 디자이너의 서비스를 담고,
    // 고를 수 있는 시작 시각은 서비스마다 그 디자이너(designer_id) 기준이다('정하지 않음' 서비스는 모두와 묶인다)
    designerName: text(),
    // 디자이너(S-414, #793, 0035). 비어 있으면 '정하지 않음'. 이 표에는 샵 칸이 없어서 같은 샵 디자이너인지는 저장 함수가 본다
    designerId: uuid().references(() => designers.id),
    // 추가 요금 옵션(S-111, #659). 올릴 때 메뉴 값을 그대로 복사한다. 없으면 빈 목록
    extraOptions: jsonb()
      .$type<ExtraOption[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    listPrice: integer().notNull(),
    durationMinutes: integer().notNull(),
    // 10/20/30/40/50 중 하나(정책값). DB는 10~50만 확인한다
    discountRate: integer().notNull(),
    // 할인가 = 정가 × (1 − 할인율) 그대로, 원 미만 버림. 서버가 계산해서 저장
    salePrice: integer().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    // 한 시간대에 같은 메뉴는 한 번만
    unique('slot_window_menus_window_id_menu_id_unique').on(t.windowId, t.menuId),
    check('slot_window_menus_service_type_check', inValues(t.serviceType, SERVICE_TYPE_KEYS)),
    check('slot_window_menus_discount_rate_check', sql`${t.discountRate} between 10 and 50`),
    check('slot_window_menus_duration_check', sql`${t.durationMinutes} > 0`),
    check('slot_window_menus_designer_name_check', designerNameCheck(t.designerName)),
    check('slot_window_menus_designer_pair_check', designerPairCheck(t.designerName, t.designerId)),
    check('slot_window_menus_extra_options_check', extraOptionsCheck(t.extraOptions)),
  ],
).enableRLS();

/**
 * 시간대 부분 마감(S-210, #616·#707 승인, 0029). 원장님이 시간대 안의 일부 시간을 다른 곳 예약으로 막은 기록이다.
 * 한 줄 = 시간대 하나 × 디자이너 하나 × 이어진 시간 하나. 사유는 늘 '다른 곳 예약'이라 칸을 두지 않는다.
 * - designer_id가 비면 그 시간대의 모든 서비스를 막고, 있으면 그 디자이너의 서비스와 '정하지 않음' 서비스를 막는다(S-110 묶음 규칙)
 * - 같은 시간을 두 번 막아도 받는다(고를 수 있는 시각을 계산할 때 합쳐서 본다)
 * - 부분 마감할 때 있던 시간대에만 남기고, 되돌리기가 없어서 고치거나 지우지 않는다(updated_at 없음, #707 🟡)
 * - 시간대 시작~끝 안인지·30분 단위인지·판매 전 시간대인지는 두 표를 같이 봐야 해서 저장 함수(정민석 partialClose)가 본다
 */
export const slotWindowBlocks = pgTable(
  'slot_window_blocks',
  {
    id: uuid().primaryKey().defaultRandom(),
    windowId: uuid()
      .notNull()
      .references(() => slotWindows.id),
    designerName: text(),
    // 디자이너(S-414, #793, 0035). 비어 있으면 모든 서비스를 막는다. 같은 샵 디자이너인지는 저장 함수가 본다
    designerId: uuid().references(() => designers.id),
    startAt: timestamptz().notNull(),
    endAt: timestamptz().notNull(),
    // 마감한 원장님
    createdBy: uuid()
      .notNull()
      .references(() => profiles.id),
    createdAt: createdAt(),
  },
  (t) => [
    check('slot_window_blocks_designer_name_check', designerNameCheck(t.designerName)),
    check(
      'slot_window_blocks_designer_pair_check',
      designerPairCheck(t.designerName, t.designerId),
    ),
    check('slot_window_blocks_time_order_check', sql`${t.endAt} > ${t.startAt}`),
    index('slot_window_blocks_window_id_idx').on(t.windowId),
  ],
).enableRLS();
