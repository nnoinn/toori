// 별점을 물을 예약 읽기 (C-508, 연결 23 #691). 서버에서만 부른다. 보내기는 rating-prompts.ts가 한다.

import 'server-only';

import { and, asc, eq, gt, isNull, lte, ne, notExists, or, sql } from 'drizzle-orm';

import type { getDb } from '@/db';
import {
  customers,
  notifications,
  reservationRatings,
  reservations,
  shops,
  slots,
} from '@/db/schema';
import { RATING_PROMPT_WINDOW_HOURS } from '@/server/policy';

type DbReader = Pick<ReturnType<typeof getDb>, 'select'>;

const HOUR_MS = 60 * 60 * 1000;

/** 별점 알림 한 건에 쓰는 값. 고객 이름·전화번호는 읽지 않는다 */
export type DueRatingPrompt = {
  reservationId: string;
  customerUserId: string;
  shopName: string;
};

const KEY_PREFIX = 'reservation.rating_prompt:customer:';

/** 예약마다 한 번만 보낸다 */
export function ratingPromptDedupeKey(reservationId: string): string {
  return `${KEY_PREFIX}${reservationId}`;
}

/**
 * 지금 별점을 물을 예약. 서비스가 끝난 지 오래되지 않은 것부터(끝난 시각 순).
 * - 서비스가 끝난 지 RATING_PROMPT_WINDOW_HOURS시간 안(끝나는 시각 ≤ 지금)
 * - 취소·무효가 아니고 노쇼로 처리되지 않음(방문 처리 전이면 묻는다)
 * - 아직 별점이 없고, 이미 물어보지 않음
 * - 탈퇴한 고객 계정은 뺀다
 */
export async function readDueRatingPrompts(
  db: DbReader,
  input: { now: Date; limit: number },
): Promise<DueRatingPrompt[]> {
  const { now, limit } = input;
  const asked = db
    .select({ one: sql`1` })
    .from(notifications)
    .where(eq(notifications.dedupeKey, sql`${KEY_PREFIX} || ${reservations.id}::text`));
  const rated = db
    .select({ one: sql`1` })
    .from(reservationRatings)
    .where(eq(reservationRatings.reservationId, reservations.id));
  return db
    .select({
      reservationId: reservations.id,
      customerUserId: customers.userId,
      shopName: shops.name,
    })
    .from(reservations)
    .innerJoin(slots, eq(slots.id, reservations.slotId))
    .innerJoin(shops, eq(shops.id, slots.shopId))
    .innerJoin(customers, eq(customers.id, reservations.customerId))
    .where(
      and(
        ne(reservations.status, 'cancelled'),
        isNull(reservations.voidedAt),
        or(isNull(reservations.visitResult), ne(reservations.visitResult, 'no_show')),
        isNull(customers.withdrawnAt),
        lte(slots.endAt, now),
        gt(slots.endAt, new Date(now.getTime() - RATING_PROMPT_WINDOW_HOURS * HOUR_MS)),
        notExists(rated),
        notExists(asked),
      ),
    )
    .orderBy(asc(slots.endAt), asc(reservations.id))
    .limit(limit);
}
