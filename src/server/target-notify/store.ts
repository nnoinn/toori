// 대상 지정 알림(A-109)의 받을 사람 고르기. 서버에서만 부른다. 알림함에 넣고 푸시를 보내는 것은 deliver.ts다.
// 고객: 탈퇴하지 않은 고객 계정. 광고성이면 광고성 정보 수신(marketing) 동의가 켜져 있어야 하고(철회하지 않은 동의가 있음, 관심 알림과 같은 기준),
//       지역을 고르면 그 지역이 관심 동네에 있어야 한다.
// 원장님: 탈퇴하지 않은 원장님 계정이고 입점 승인된 샵이 있어야 한다. 지역·업종은 그 샵 기준이다.
// 특정 계정: 그 계정 하나(탈퇴하지 않았으면). 원장님은 승인 전·반려여도 받는다(입점 심사 안내 등).

import 'server-only';

import { and, asc, count, eq, exists, inArray, isNull, type SQL, sql } from 'drizzle-orm';

import type { getDb } from '@/db';
import { customers, interestAreas, owners, shops, termsAgreements } from '@/db/schema';

import type { TargetFilter } from './rules';

type Db = ReturnType<typeof getDb>;
type DbReader = Pick<Db, 'select'>;

const one = sql`1`;

function customerConditions(db: DbReader, filter: TargetFilter): SQL[] {
  const conditions: SQL[] = [isNull(customers.withdrawnAt)];
  if (filter.accountIds !== null) conditions.push(inArray(customers.id, filter.accountIds));
  if (filter.kind === 'ad') {
    conditions.push(
      exists(
        db
          .select({ one })
          .from(termsAgreements)
          .where(
            and(
              eq(termsAgreements.userId, customers.userId),
              eq(termsAgreements.accountType, 'customer'),
              eq(termsAgreements.termsType, 'marketing'),
              isNull(termsAgreements.withdrawnAt),
            ),
          ),
      ),
    );
  }
  if (filter.regionCodes.length > 0) {
    conditions.push(
      exists(
        db
          .select({ one })
          .from(interestAreas)
          .where(
            and(
              eq(interestAreas.customerId, customers.id),
              inArray(interestAreas.sigunguCode, filter.regionCodes),
            ),
          ),
      ),
    );
  }
  return conditions;
}

function ownerConditions(db: DbReader, filter: TargetFilter): SQL[] {
  const conditions: SQL[] = [isNull(owners.withdrawnAt)];
  if (filter.accountIds !== null) {
    conditions.push(inArray(owners.id, filter.accountIds));
    return conditions;
  }
  const shopConditions: SQL[] = [eq(shops.ownerId, owners.id), eq(shops.status, 'approved')];
  if (filter.regionCodes.length > 0) {
    shopConditions.push(inArray(shops.sigunguCode, filter.regionCodes));
  }
  if (filter.categories.length > 0) shopConditions.push(inArray(shops.category, filter.categories));
  conditions.push(
    exists(
      db
        .select({ one })
        .from(shops)
        .where(and(...shopConditions)),
    ),
  );
  return conditions;
}

/** 조건에 맞는 받을 사람 수 */
export async function countTargetRecipients(db: DbReader, filter: TargetFilter): Promise<number> {
  const [row] =
    filter.audience === 'customer'
      ? await db
          .select({ n: count() })
          .from(customers)
          .where(and(...customerConditions(db, filter)))
      : await db
          .select({ n: count() })
          .from(owners)
          .where(and(...ownerConditions(db, filter)));
  return row?.n ?? 0;
}

/** 조건에 맞는 받을 사람 모두의 로그인 id(profiles.id). 계정을 만든 순서다. 사람 수로 자르지 않는다(NOTI-23) */
export async function selectTargetRecipients(
  db: DbReader,
  filter: TargetFilter,
): Promise<string[]> {
  const rows =
    filter.audience === 'customer'
      ? await db
          .select({ userId: customers.userId })
          .from(customers)
          .where(and(...customerConditions(db, filter)))
          .orderBy(asc(customers.createdAt), asc(customers.id))
      : await db
          .select({ userId: owners.userId })
          .from(owners)
          .where(and(...ownerConditions(db, filter)))
          .orderBy(asc(owners.createdAt), asc(owners.id));
  return rows.map((row) => row.userId);
}
