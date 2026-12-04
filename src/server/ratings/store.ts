// 이용 만족도 별점(C-508, 연결 23 #691) 저장·조회. 서버에서만 부른다. customerId는 requireCustomer()·세션에서 받은 값만 넘긴다(X-102).

import 'server-only';

import { and, desc, eq, gt, isNull, lte, ne, notExists, or, sql } from 'drizzle-orm';

import type { getDb } from '@/db';
import { reservationRatings, reservations, shops, slots } from '@/db/schema';
import type { ReservationStatus, VisitResult } from '@/db/schema/payments';

import type { RatingTarget } from './rules';

type Db = ReturnType<typeof getDb>;
type DbReader = Pick<Db, 'select'>;
type DbWriter = Pick<Db, 'insert'>;
type DbUpdater = Pick<Db, 'update'>;

const HOUR_MS = 60 * 60 * 1000;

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

/**
 * 별점을 넣거나 고친다(예약 하나에 한 줄, 12/2 nnoinn). 이미 있으면 점수만 바꾸고 처음 남긴 때(createdAt)는 그대로다.
 * 동시에 두 번 눌러도 한 줄이고 나중 점수가 남는다
 */
export async function upsertRating(
  db: DbWriter,
  input: { reservationId: string; score: number },
): Promise<{ score: number; createdAt: Date }> {
  const [row] = await db
    .insert(reservationRatings)
    .values({ reservationId: input.reservationId, score: input.score })
    .onConflictDoUpdate({
      target: reservationRatings.reservationId,
      // 고친 때를 남긴다(0031). 처음 남길 때는 기본값(남긴 때와 같은 now())
      set: { score: input.score, updatedAt: sql`now()` },
    })
    .returning({ score: reservationRatings.score, createdAt: reservationRatings.createdAt });
  return row;
}

/** 끝날 즈음 별점 모달에 보여 줄 예약 하나(C-508, #691) */
export type RatingPrompt = {
  reservationId: string;
  shopName: string;
  menuName: string;
  /** 서비스가 끝나는 시각. 마감 시각(closesAt)은 부른 쪽이 ratingClosesAt으로 계산한다 */
  endAt: Date;
};

/**
 * 그 고객에게 지금 별점을 물을 예약 하나. 끝났고(끝나는 시각 ≤ 지금) 끝난 지 windowHours시간 안이며,
 * 취소·무효·노쇼가 아니고 별점이 없고 아직 모달을 띄우지 않은 예약 중 가장 최근에 끝난 것. 없으면 null
 */
export async function selectRatingPrompt(
  db: DbReader,
  input: { customerId: string; now: Date; windowHours: number },
): Promise<RatingPrompt | null> {
  const rated = db
    .select({ one: sql`1` })
    .from(reservationRatings)
    .where(eq(reservationRatings.reservationId, reservations.id));
  const [row] = await db
    .select({
      reservationId: reservations.id,
      shopName: shops.name,
      menuName: slots.menuName,
      endAt: slots.endAt,
    })
    .from(reservations)
    .innerJoin(slots, eq(slots.id, reservations.slotId))
    .innerJoin(shops, eq(shops.id, slots.shopId))
    .where(
      and(
        eq(reservations.customerId, input.customerId),
        ne(reservations.status, 'cancelled'),
        isNull(reservations.voidedAt),
        or(isNull(reservations.visitResult), ne(reservations.visitResult, 'no_show')),
        isNull(reservations.ratingPromptShownAt),
        lte(slots.endAt, input.now),
        gt(slots.endAt, new Date(input.now.getTime() - input.windowHours * HOUR_MS)),
        notExists(rated),
      ),
    )
    .orderBy(slots.endAt, reservations.id) // 돌연변이: 오래된 것부터
    .limit(1);
  return row ?? null;
}

/**
 * 그 고객의 예약에 모달을 띄운 시각을 남긴다(예약마다 한 번, 이미 남겼으면 그대로). 그 고객의 예약이면 true, 아니면(없거나 남의 예약) false
 */
export async function markRatingPromptShownAt(
  db: DbUpdater & DbReader,
  input: { reservationId: string; customerId: string; now: Date },
): Promise<boolean> {
  const mine = and(
    eq(reservations.id, input.reservationId),
    eq(reservations.customerId, input.customerId),
  );
  await db
    .update(reservations)
    .set({ ratingPromptShownAt: input.now })
    .where(and(mine, isNull(reservations.ratingPromptShownAt)));
  const [row] = await db.select({ id: reservations.id }).from(reservations).where(mine).limit(1);
  return Boolean(row);
}
