// 수수료 등급 알림(X-210)을 받을 원장님 읽기. 서버에서만 부른다. 보내기는 fee-grade-notices.ts가 한다.
// 등급은 샵의 수수료 이야기라 원장님에게만 보내고, 매니저와 디자이너는 넣지 않는다(S-506). 탈퇴한 샵도 뺀다.

import 'server-only';

import { and, asc, eq, gt, isNotNull, isNull, lte, ne, notExists, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

import type { getDb } from '@/db';
import { owners, shopFeeGrades, shops } from '@/db/schema';

import { ENDING_NOTICE_DAYS, endingNoticeEndsBy } from './fee-grade-notice-rules';

type DbReader = Pick<ReturnType<typeof getDb>, 'select'>;

/** 거두지 않은 등급 기록과 그 샵의 원장님 */
function gradesWithOwner(db: DbReader) {
  return db
    .select({
      gradeId: shopFeeGrades.id,
      userId: owners.userId,
      endsAt: shopFeeGrades.endsAt,
    })
    .from(shopFeeGrades)
    .innerJoin(shops, eq(shops.id, shopFeeGrades.shopId))
    .innerJoin(owners, eq(owners.id, shops.ownerId))
    .$dynamic();
}

const reachable = and(
  isNull(shopFeeGrades.revokedAt),
  ne(shops.status, 'withdrawn'),
  isNull(owners.withdrawnAt),
);

/** 저절로 파트너가 된 샵의 원장님. createdAfter가 있으면 그 뒤에 만든 기록만. 운영자가 준 파트너는 준 화면이 알린다(#1204) */
export async function readPartnerNotices(
  db: DbReader,
  createdAfter: Date | null,
): Promise<{ gradeId: string; userId: string }[]> {
  return gradesWithOwner(db)
    .where(
      and(
        reachable,
        eq(shopFeeGrades.grade, 'partner'),
        isNull(shopFeeGrades.grantedBy),
        createdAfter ? gt(shopFeeGrades.createdAt, createdAfter) : undefined,
      ),
    )
    .orderBy(asc(shopFeeGrades.createdAt), asc(shopFeeGrades.id));
}

/**
 * 곧 끝나는 등급(우수)의 원장님. 끝나는 때에 바로 이어지는 등급을 이미 받았으면 수수료가 오르지 않으므로 뺀다.
 * 줄 때 이미 7일이 남지 않은 등급도 뺀다. 등급을 줬다는 알림이 끝나는 날을 알려 준다
 */
export async function readEndingNotices(
  db: DbReader,
  now: Date,
): Promise<{ gradeId: string; userId: string; endsAt: Date }[]> {
  const next = alias(shopFeeGrades, 'next_grade');
  const rows = await gradesWithOwner(db)
    .where(
      and(
        reachable,
        isNotNull(shopFeeGrades.endsAt),
        gt(shopFeeGrades.endsAt, now),
        lte(shopFeeGrades.endsAt, endingNoticeEndsBy(now)),
        lte(
          shopFeeGrades.createdAt,
          sql`${shopFeeGrades.endsAt} - make_interval(days => ${ENDING_NOTICE_DAYS + 1})`,
        ),
        notExists(
          db
            .select({ id: next.id })
            .from(next)
            .where(
              and(
                eq(next.shopId, shopFeeGrades.shopId),
                isNull(next.revokedAt),
                lte(next.startsAt, shopFeeGrades.endsAt),
                or(isNull(next.endsAt), gt(next.endsAt, shopFeeGrades.endsAt)),
              ),
            ),
        ),
      ),
    )
    .orderBy(asc(shopFeeGrades.endsAt), asc(shopFeeGrades.id));
  return rows.flatMap(({ endsAt, ...row }) => (endsAt ? [{ ...row, endsAt }] : []));
}
