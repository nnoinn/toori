// 알림 보내기 화면(A-109)의 조회: 고를 수 있는 지역, 정해서 연 받는 사람, 최근 보낸 기록. 운영자 화면에서만 부른다.

import 'server-only';

import { and, countDistinct, desc, eq, isNull } from 'drizzle-orm';

import type { getDb } from '@/db';
import { adminActions, adminProfiles, customers, interestAreas, owners, shops } from '@/db/schema';
import { findRegion, regionFullName } from '@/features/map/regions';
import { TARGET_NOTIFY_ACTION, type TargetAudience } from '@/server/target-notify/rules';

import type { RegionOption } from './region-search';

type Db = ReturnType<typeof getDb>;
type DbReader = Pick<Db, 'select'>;

function toOptions(rows: { code: string; count: number }[]): RegionOption[] {
  return rows
    .map((row) => {
      const region = findRegion(row.code);
      return {
        code: row.code,
        name: region ? regionFullName(region) : row.code,
        sido: region?.sido ?? '',
        count: row.count,
      };
    })
    .sort((a, b) => b.count - a.count || a.code.localeCompare(b.code));
}

/**
 * 고를 수 있는 지역: 고객은 탈퇴하지 않은 고객의 관심 동네, 원장님은 탈퇴하지 않은 원장님의 입점 승인된 샵 지역.
 * 사람이 있는 지역만, 사람 수가 많은 순으로
 */
export async function selectRegionOptions(
  db: DbReader,
): Promise<Record<TargetAudience, RegionOption[]>> {
  const [customerRows, ownerRows] = await Promise.all([
    db
      .select({ code: interestAreas.sigunguCode, count: countDistinct(customers.id) })
      .from(interestAreas)
      .innerJoin(customers, eq(customers.id, interestAreas.customerId))
      .where(isNull(customers.withdrawnAt))
      .groupBy(interestAreas.sigunguCode),
    db
      .select({ code: shops.sigunguCode, count: countDistinct(owners.id) })
      .from(shops)
      .innerJoin(owners, eq(owners.id, shops.ownerId))
      .where(and(eq(shops.status, 'approved'), isNull(owners.withdrawnAt)))
      .groupBy(shops.sigunguCode),
  ]);
  return { customer: toOptions(customerRows), owner: toOptions(ownerRows) };
}

/** 정해서 연 받는 사람. 고객은 닉네임, 원장님은 샵 이름으로 보여 준다(이름·연락처는 보이지 않는다). 없거나 탈퇴했으면 null */
export async function readTargetAccount(
  db: DbReader,
  to: { audience: TargetAudience; id: string },
): Promise<{ audience: TargetAudience; id: string; label: string } | null> {
  if (to.audience === 'customer') {
    const [row] = await db
      .select({ nickname: customers.nickname })
      .from(customers)
      .where(and(eq(customers.id, to.id), isNull(customers.withdrawnAt)));
    return row ? { ...to, label: row.nickname ?? '닉네임 없음' } : null;
  }
  const rows = await db
    .select({ shopName: shops.name })
    .from(owners)
    .leftJoin(shops, eq(shops.ownerId, owners.id))
    .where(and(eq(owners.id, to.id), isNull(owners.withdrawnAt)))
    .orderBy(desc(shops.createdAt))
    .limit(1);
  if (rows.length === 0) return null;
  return { ...to, label: rows[0].shopName ?? '샵 없음' };
}

export type TargetSendRow = {
  id: string;
  createdAt: Date;
  /** 보낸 운영자 이름. 운영자 프로필이 없으면 null */
  adminName: string | null;
  /** 대상 조건·종류·받은 수·제목 */
  memo: string | null;
};

/** 최근 보낸 기록(운영자 처리 기록 notification.target_send) limit줄 */
export async function selectRecentTargetSends(
  db: DbReader,
  limit: number,
): Promise<TargetSendRow[]> {
  return db
    .select({
      id: adminActions.id,
      createdAt: adminActions.createdAt,
      adminName: adminProfiles.name,
      memo: adminActions.memo,
    })
    .from(adminActions)
    .leftJoin(adminProfiles, eq(adminProfiles.userId, adminActions.adminId))
    .where(eq(adminActions.action, TARGET_NOTIFY_ACTION))
    .orderBy(desc(adminActions.createdAt), desc(adminActions.id))
    .limit(limit);
}
