// 이용 만족도 별점(C-508, 연결 23 #691) 저장·조회. 서버에서만 부른다. customerId는 requireCustomer()·세션에서 받은 값만 넘긴다(X-102).

import 'server-only';

import { and, eq } from 'drizzle-orm';

import type { getDb } from '@/db';
import { reservationRatings, reservations, slots } from '@/db/schema';
import type { ReservationStatus, VisitResult } from '@/db/schema/payments';

import type { RatingTarget } from './rules';

type Db = ReturnType<typeof getDb>;
type DbReader = Pick<Db, 'select'>;
type DbWriter = Pick<Db, 'insert'>;

/** 그 고객의 예약이면 별점 상태를 정하는 값을, 아니면(없거나 남의 예약) null을 돌려준다 */
export async function readRatingTarget(
  db: DbReader,
  input: { reservationId: string; customerId: string },
): Promise<RatingTarget | null> {
  const [row] = await db
    .select({
      status: reservations.status,
      visitResult: reservations.visitResult,
      voidedAt: reservations.voidedAt,
      endAt: slots.endAt,
      score: reservationRatings.score,
    })
    .from(reservations)
    .innerJoin(slots, eq(slots.id, reservations.slotId))
    .leftJoin(reservationRatings, eq(reservationRatings.reservationId, reservations.id))
    .where(
      and(eq(reservations.id, input.reservationId), eq(reservations.customerId, input.customerId)),
    )
    .limit(1);
  if (!row) return null;
  return {
    ...row,
    status: row.status as ReservationStatus,
    visitResult: row.visitResult as VisitResult | null,
  };
}

/** 별점을 넣는다. 이미 남긴 예약이면(예약 하나에 한 줄) 넣지 않고 null */
export async function insertRating(
  db: DbWriter,
  input: { reservationId: string; score: number },
): Promise<{ score: number; createdAt: Date } | null> {
  const [row] = await db
    .insert(reservationRatings)
    .values({ reservationId: input.reservationId, score: input.score })
    .onConflictDoNothing()
    .returning({ score: reservationRatings.score, createdAt: reservationRatings.createdAt });
  return row ?? null;
}
