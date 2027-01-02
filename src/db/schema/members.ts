// 샵 연결·초대 링크·샵 작업 기록 (S-415 디자이너 계정, #793 12/8 nnoinn 승인, 마이그레이션 ③).
// owners는 '원장님 쪽 계정(사람: 이름·번호)'이고, 누가 어느 샵에 무엇으로 있는지는 shop_members가 정한다.
// 초대받은 사람은 owners 한 줄만 만들고 샵은 만들지 않는다. 원장님 쪽 계정은 한 번에 샵 하나에만 연결된다.
//
// 앱은 샵·원장님 쪽 계정·디자이너를 지우지 않는다(탈퇴도 표시만 한다). 지우는 것은 시드·시나리오·테스트 정리뿐이라,
// 그때 연결·초대·작업 기록도 같이 지워지게 외래 키를 ON DELETE CASCADE로 둔다. 앱에서 연결·작업 기록을 직접 지우는 것은
// 트리거가 막는다(같이 지워질 때만 통과).

import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  jsonb,
  pgTable,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { owners } from './accounts';
import { designers, shops } from './shops';
import { createdAt, inValues, timestamptz } from './types';

/** 연결의 역할: 원장님(입점을 신청한 계정) / 서브관리자(초대 링크로 들어온 계정) */
export const SHOP_MEMBER_ROLES = ['owner', 'staff'] as const;
export type ShopMemberRole = (typeof SHOP_MEMBER_ROLES)[number];

/**
 * 연결이 끝난 이유: removed 원장님이 내보냄, left 서브관리자가 나감, withdrawn 그 계정이 탈퇴,
 * shop_closed 원장님이 탈퇴해서 샵의 다른 연결이 끝남, admin 운영자가 끊음(누가 끊었는지는 admin_actions)
 */
export const SHOP_MEMBER_END_REASONS = [
  'removed',
  'left',
  'withdrawn',
  'shop_closed',
  'admin',
] as const;
export type ShopMemberEndReason = (typeof SHOP_MEMBER_END_REASONS)[number];

/** 샵 작업 기록에 남는 그때의 역할 */
export const SHOP_ACTOR_ROLES = ['owner', 'manager', 'designer'] as const;
export type ShopActorRole = (typeof SHOP_ACTOR_ROLES)[number];

/**
 * 샵 연결. 원장님도 이 표에 있다(가입 때 샵을 만들면 트리거가 같이 만든다). 끝난 연결은 지우거나 고치지 않고 기록으로 남는다.
 * 원장님을 되살리면 끝난 줄을 다시 여는 대신 새 줄을 만든다(언제 끝났다가 돌아왔는지 남게).
 * 끝나지 않은 줄 기준으로 한 계정에 연결 하나, 한 샵에 원장님 하나, 한 디자이너에 계정 하나다.
 * shops.owner_id와 끝나지 않은 원장님 줄은 늘 같다(원장님을 넘기는 기능은 없다)
 */
export const shopMembers = pgTable(
  'shop_members',
  {
    id: uuid().primaryKey().defaultRandom(),
    shopId: uuid()
      .notNull()
      .references(() => shops.id, { onDelete: 'cascade' }),
    ownerId: uuid()
      .notNull()
      .references(() => owners.id, { onDelete: 'cascade' }),
    role: text().notNull(),
    // 매니저(서브관리자만). 원장님이 켜고 끈다. 다음 요청부터 바로 바뀐다
    isManager: boolean().notNull().default(false),
    // 연결된 디자이너(같은 샵 디자이너만, 복합 외래 키). 매니저만인 계정은 비어 있다
    designerId: uuid(),
    // 원장님이 계정마다 켜고 끄는 권한 네 가지(S-415 '권한 고르기', #1197). 비어 있으면 역할의 기본값이고,
    // 매니저를 주거나 빼면 같은 저장에서 모두 비운다. 원장님은 늘 다 할 수 있어서 비운다
    canViewSettlements: boolean(), // 정산·통계 보기
    canCancelReservations: boolean(), // 예약 취소하기
    canViewAllReservations: boolean(), // 샵 전체 예약 보기(매니저는 늘 보므로 비운다)
    canEditMenus: boolean(), // 메뉴·가격표 고치기
    // 초대 링크를 만든 원장님 쪽 계정(서브관리자만)
    invitedBy: uuid().references(() => owners.id, { onDelete: 'cascade' }),
    joinedAt: timestamptz().notNull().defaultNow(),
    endedAt: timestamptz(),
    endReason: text(),
    // 끝낸 계정: 내보냄은 원장님, 나감·탈퇴는 본인, 샵 탈퇴는 탈퇴한 원장님. 운영자가 끊으면 비운다(admin_actions에 남는다)
    endedBy: uuid().references(() => owners.id, { onDelete: 'cascade' }),
  },
  (t) => [
    check('shop_members_role_check', inValues(t.role, SHOP_MEMBER_ROLES)),
    check(
      'shop_members_end_reason_check',
      sql`${t.endReason} is null or ${inValues(t.endReason, SHOP_MEMBER_END_REASONS)}`,
    ),
    // 원장님 줄은 매니저가 아니고 디자이너·초대한 사람이 비어 있다
    check(
      'shop_members_owner_check',
      sql`${t.role} <> 'owner' or (not ${t.isManager} and ${t.designerId} is null and ${t.invitedBy} is null)`,
    ),
    // 서브관리자 줄은 매니저이거나 디자이너가 있고, 초대한 사람이 있다
    check(
      'shop_members_staff_check',
      sql`${t.role} <> 'staff' or ((${t.isManager} or ${t.designerId} is not null) and ${t.invitedBy} is not null)`,
    ),
    // 원장님은 늘 다 할 수 있어서 고른 권한이 없다
    check(
      'shop_members_owner_permissions_check',
      sql`${t.role} <> 'owner' or num_nonnulls(${t.canViewSettlements}, ${t.canCancelReservations}, ${t.canViewAllReservations}, ${t.canEditMenus}) = 0`,
    ),
    // 매니저는 샵 전체 예약을 늘 봐서 고르지 않는다
    check(
      'shop_members_manager_permissions_check',
      sql`not ${t.isManager} or ${t.canViewAllReservations} is null`,
    ),
    // 끝난 시각과 이유는 같이 채운다
    check('shop_members_ended_check', sql`(${t.endedAt} is null) = (${t.endReason} is null)`),
    // 운영자가 끊었거나 끝나지 않았으면 끝낸 계정이 비어 있고, 그 밖에는 있다
    check(
      'shop_members_ended_by_check',
      sql`case when ${t.endReason} is null or ${t.endReason} = 'admin' then ${t.endedBy} is null else ${t.endedBy} is not null end`,
    ),
    check(
      'shop_members_ended_at_check',
      sql`${t.endedAt} is null or ${t.endedAt} >= ${t.joinedAt}`,
    ),
    foreignKey({
      name: 'shop_members_shop_designer_fk',
      columns: [t.shopId, t.designerId],
      foreignColumns: [designers.shopId, designers.id],
    }).onDelete('cascade'),
    // 지금 계정의 샵·역할(getCurrentAccount)이 요청마다 이 인덱스로 찾는다
    uniqueIndex('shop_members_owner_id_active_unique')
      .on(t.ownerId)
      .where(sql`${t.endedAt} is null`),
    uniqueIndex('shop_members_shop_owner_active_unique')
      .on(t.shopId)
      .where(sql`${t.role} = 'owner' and ${t.endedAt} is null`),
    uniqueIndex('shop_members_designer_id_active_unique')
      .on(t.designerId)
      .where(sql`${t.endedAt} is null and ${t.designerId} is not null`),
    // 알림 받는 사람(끝나지 않은 줄)과 운영자 샵 상세의 계정 목록(끝난 줄 포함)
    index('shop_members_shop_id_joined_at_idx').on(t.shopId, t.joinedAt),
  ],
).enableRLS();

/**
 * 초대 링크(원장님만 만든다). 링크의 토큰은 32바이트 무작위 값이라 저장하지 않고 SHA-256 해시(16진수 64자)만 남긴다.
 * 한 디자이너에 열린 링크(쓰지도 취소하지도 않은 것, 기한이 지난 것 포함)는 하나이고, 디자이너 없이 매니저만 초대하는 링크도
 * 샵마다 열린 것은 하나다. 새로 만들면 같은 트랜잭션에서 예전 링크를 취소한다. 받기는 링크·계정·디자이너를 잠그고 확인한다
 */
export const shopInvites = pgTable(
  'shop_invites',
  {
    id: uuid().primaryKey().defaultRandom(),
    shopId: uuid()
      .notNull()
      .references(() => shops.id, { onDelete: 'cascade' }),
    tokenHash: text().notNull().unique('shop_invites_token_hash_unique'),
    // 디자이너로 초대(같은 샵 디자이너만, 복합 외래 키). 매니저만 초대면 비어 있다
    designerId: uuid(),
    grantManager: boolean().notNull().default(false),
    createdBy: uuid()
      .notNull()
      .references(() => owners.id, { onDelete: 'cascade' }),
    // 만든 때 + INVITE_EXPIRY_DAYS(7일)
    expiresAt: timestamptz().notNull(),
    usedAt: timestamptz(),
    usedBy: uuid().references(() => owners.id, { onDelete: 'cascade' }),
    // 취소(원장님이 [링크 취소]를 눌렀거나 새 링크를 만들었다)
    canceledAt: timestamptz(),
    createdAt: createdAt(),
  },
  (t) => [
    check('shop_invites_token_hash_check', sql`${t.tokenHash} ~ '^[0-9a-f]{64}$'`),
    // 디자이너가 없으면(매니저만 초대) 매니저 권한을 준다
    check('shop_invites_target_check', sql`${t.designerId} is not null or ${t.grantManager}`),
    check('shop_invites_used_check', sql`(${t.usedAt} is null) = (${t.usedBy} is null)`),
    // 쓴 링크와 취소한 링크는 같이 있을 수 없다
    check('shop_invites_used_canceled_check', sql`${t.usedAt} is null or ${t.canceledAt} is null`),
    check('shop_invites_expires_at_check', sql`${t.expiresAt} > ${t.createdAt}`),
    foreignKey({
      name: 'shop_invites_shop_designer_fk',
      columns: [t.shopId, t.designerId],
      foreignColumns: [designers.shopId, designers.id],
    }).onDelete('cascade'),
    uniqueIndex('shop_invites_designer_open_unique')
      .on(t.designerId)
      .where(sql`${t.designerId} is not null and ${t.usedAt} is null and ${t.canceledAt} is null`),
    uniqueIndex('shop_invites_manager_open_unique')
      .on(t.shopId)
      .where(sql`${t.designerId} is null and ${t.usedAt} is null and ${t.canceledAt} is null`),
    index('shop_invites_shop_id_created_at_idx').on(t.shopId, t.createdAt),
  ],
).enableRLS();

/**
 * 샵 작업 기록. 누가 어떤 역할로 샵 데이터를 바꿨는지 남긴다(S-415 '누가 했는지 기록'). 3-C에서는 운영자 샵 상세에서 본다.
 * action·target_type은 종류가 계속 늘어나서 check를 두지 않는다(운영자 작업 기록과 같다).
 * 작업 이름과 대상 종류는 src/server/shop-actions/names.ts에 있고 recordShopActions로 남긴다. 예: slot.create, reservation.visit, member.remove
 * detail에는 바뀐 값 요약만 넣고 사람 이름·번호 같은 개인정보는 넣지 않는다(그래서 탈퇴 정리에서 지우지 않는다).
 * 앱에서 고치거나 지울 수 없다(트리거, 운영자 작업 기록 0016과 같다)
 */
export const shopActions = pgTable(
  'shop_actions',
  {
    id: uuid().primaryKey().defaultRandom(),
    shopId: uuid()
      .notNull()
      .references(() => shops.id, { onDelete: 'cascade' }),
    actorOwnerId: uuid()
      .notNull()
      .references(() => owners.id, { onDelete: 'cascade' }),
    actorRole: text().notNull(),
    action: text().notNull(),
    targetType: text().notNull(),
    targetId: uuid().notNull(),
    detail: jsonb()
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    createdAt: createdAt(),
  },
  (t) => [
    check('shop_actions_actor_role_check', inValues(t.actorRole, SHOP_ACTOR_ROLES)),
    check('shop_actions_detail_check', sql`jsonb_typeof(${t.detail}) = 'object'`),
    index('shop_actions_shop_id_created_at_idx').on(t.shopId, t.createdAt),
  ],
).enableRLS();
