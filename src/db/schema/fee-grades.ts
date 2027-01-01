// 수수료 등급 (X-210, #1202 12/31 nnoinn 승인). 샵에 준 등급의 기록이다.
// 등급은 파트너·일반·우수 셋으로 고정이라 등급을 담는 표는 두지 않고, 등급마다의 수수료율은 정책 파일(src/server/policy/fees.ts)에 둔다.
// 살아 있는 기록이 없는 샵이 일반이라 일반은 이 표에 적지 않는다.

import { sql } from 'drizzle-orm';
import { check, pgTable, text, uuid } from 'drizzle-orm/pg-core';

import { profiles } from './accounts';
import { shops } from './shops';
import { createdAt, inValues, timestamptz } from './types';

/** 샵에 주는 등급: partner 파트너(끝나는 날 없음), excellent 우수(끝나는 날까지) */
export const GRANTED_FEE_GRADES = ['partner', 'excellent'] as const;
export type GrantedFeeGrade = (typeof GRANTED_FEE_GRADES)[number];

/** 예약에 남기는 그때의 등급. 기록이 없던 샵은 standard(일반)다 */
export const FEE_GRADES = ['partner', 'standard', 'excellent'] as const;
export type FeeGrade = (typeof FEE_GRADES)[number];

/**
 * 샵에 수수료 등급을 준 기록. 정산 문의가 왔을 때 보여 줄 기록이라 거래 기록처럼 남긴다(탈퇴하고 30일 뒤 정리에서도 지우지 않는다).
 * 지울 수 없고, 비어 있던 거둔 칸(revoked_*)을 한 번 채우는 것 말고는 고칠 수 없다(트리거 shop_fee_grades_guard, 0049).
 * 한 샵에 같은 때 살아 있는 등급은 하나다: 거두지 않은 기록끼리 기간이 겹치지 않게 EXCLUDE 제약(shop_fee_grades_no_overlap, 0049)이 막는다.
 * 앞 기간이 끝나는 때와 다음 기간이 시작하는 때가 같으면 겹치지 않아서 다음 기간을 미리 줄 수 있다.
 * 샵을 지우는 것은 시드·테스트 정리뿐이라 그때 같이 지워지게 둔다(shop_members와 같다)
 */
export const shopFeeGrades = pgTable(
  'shop_fee_grades',
  {
    id: uuid().primaryKey().defaultRandom(),
    shopId: uuid()
      .notNull()
      .references(() => shops.id, { onDelete: 'cascade' }),
    grade: text().notNull(),
    startsAt: timestamptz().notNull(),
    // 끝나는 날의 다음 날 0시(한국 시간). 파트너는 비어 있고 우수는 꼭 있다
    endsAt: timestamptz(),
    // 운영자가 준 사유와 운영자. 저절로 준 파트너는 둘 다 비어 있다
    reason: text(),
    grantedBy: uuid().references(() => profiles.id),
    createdAt: createdAt(),
    // 중간에 거둔 시각·운영자·사유. 저절로 바뀐 것이면 revoked_by만 비어 있다
    revokedAt: timestamptz(),
    revokedBy: uuid().references(() => profiles.id),
    revokeReason: text(),
  },
  (t) => [
    check('shop_fee_grades_grade_check', inValues(t.grade, GRANTED_FEE_GRADES)),
    check('shop_fee_grades_ends_at_check', sql`${t.endsAt} is null or ${t.endsAt} > ${t.startsAt}`),
    check('shop_fee_grades_partner_check', sql`${t.grade} <> 'partner' or ${t.endsAt} is null`),
    check(
      'shop_fee_grades_excellent_check',
      sql`${t.grade} <> 'excellent' or (${t.endsAt} is not null and ${t.grantedBy} is not null)`,
    ),
    check('shop_fee_grades_granted_check', sql`(${t.reason} is null) = (${t.grantedBy} is null)`),
    // 거둔 시각과 사유는 같이 있고, 거둔 운영자는 거둔 기록에만 있다
    check(
      'shop_fee_grades_revoked_check',
      sql`(${t.revokedAt} is null) = (${t.revokeReason} is null) and (${t.revokedBy} is null or ${t.revokedAt} is not null)`,
    ),
  ],
).enableRLS();
