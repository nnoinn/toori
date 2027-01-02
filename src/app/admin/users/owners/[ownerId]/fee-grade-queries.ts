// 원장님 상세의 수수료 등급 카드(A-118) 읽기. 화면(page)이 ensureAdminPage()로 관리자를 확인한 뒤 부른다. 읽기만 한다.

import 'server-only';

import { and, desc, eq } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

import type { getDb } from '@/db';
import { adminProfiles, shopFeeGrades, shops } from '@/db/schema';
import type { GrantedFeeGrade } from '@/db/schema/fee-grades';
import { FALLBACK_ADMIN_NAME } from '@/server/admin/admin-name';
import { everApprovedShop } from '@/server/shops/ever-approved';

export type FeeGradeRecord = {
  id: string;
  grade: GrantedFeeGrade;
  startsAt: Date;
  /** 끝나는 때(마지막 날의 다음 날 0시). 파트너는 null */
  endsAt: Date | null;
  /** 준 사유와 준 운영자. 저절로 된 파트너는 둘 다 null */
  reason: string | null;
  givenBy: string | null;
  /** 중간에 거둔 때와 사유, 거둔 운영자. 거두지 않았으면 모두 null, 저절로 거뒀으면 revokedBy만 null */
  revokedAt: Date | null;
  revokeReason: string | null;
  revokedBy: string | null;
};

/** 그 샵의 등급 기록. 최근에 준 것부터 모두(자르지 않는다). 한 번도 승인되지 않은 샵은 등급이 없어서 null */
export async function selectFeeGradeRecords(
  db: Pick<ReturnType<typeof getDb>, 'select'>,
  shopId: string,
): Promise<FeeGradeRecord[] | null> {
  const [shop] = await db
    .select({ id: shops.id })
    .from(shops)
    .where(and(eq(shops.id, shopId), everApprovedShop(db)));
  if (!shop) return null;

  const giver = alias(adminProfiles, 'giver');
  const revoker = alias(adminProfiles, 'revoker');
  const rows = await db
    .select({
      id: shopFeeGrades.id,
      grade: shopFeeGrades.grade,
      startsAt: shopFeeGrades.startsAt,
      endsAt: shopFeeGrades.endsAt,
      reason: shopFeeGrades.reason,
      grantedBy: shopFeeGrades.grantedBy,
      giverName: giver.name,
      revokedAt: shopFeeGrades.revokedAt,
      revokeReason: shopFeeGrades.revokeReason,
      revokedById: shopFeeGrades.revokedBy,
      revokerName: revoker.name,
    })
    .from(shopFeeGrades)
    .leftJoin(giver, eq(giver.userId, shopFeeGrades.grantedBy))
    .leftJoin(revoker, eq(revoker.userId, shopFeeGrades.revokedBy))
    .where(eq(shopFeeGrades.shopId, shopId))
    .orderBy(desc(shopFeeGrades.createdAt), desc(shopFeeGrades.id));
  return rows.map(({ grantedBy, giverName, revokedById, revokerName, ...row }) => ({
    ...row,
    // DB의 check 제약이 파트너·우수만 허용한다
    grade: row.grade as GrantedFeeGrade,
    givenBy: grantedBy === null ? null : (giverName ?? FALLBACK_ADMIN_NAME),
    revokedBy: revokedById === null ? null : (revokerName ?? FALLBACK_ADMIN_NAME),
  }));
}
