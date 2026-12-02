'use server';

// 이용 만족도 별점 남기기 (C-508, 연결 23 #691). 내 예약 상세의 별점 칸이 부른다. 고객만(requireCustomer), 세션 고객의 예약만.
// 서비스가 끝난 뒤 7일 안에, 예약 하나에 한 번. 취소·무효·노쇼 예약에는 남길 수 없다. 별점은 운영자만 본다.

import { z } from 'zod';

import { getDb } from '@/db';
import { getRequestNow } from '@/lib/request-time';
import { requireCustomer } from '@/server/auth';

import { ratingFail, type RatingResult } from './errors';
import { isRatingScore, ratingBlocker, ratingState } from './rules';
import { insertRating, readRatingTarget } from './store';

const idSchema = z.uuid();

/**
 * 별점을 남긴다. 실패: INVALID_SCORE, RESERVATION_NOT_FOUND(없거나 남의 예약), NOT_ENDED, RATING_CLOSED,
 * NOT_RATABLE(취소·무효·노쇼), ALREADY_RATED. 로그인 실패는 requireCustomer 그대로
 */
export async function submitRating(input: {
  reservationId: string;
  score: number;
}): Promise<RatingResult<{ score: number; createdAt: Date }>> {
  const auth = await requireCustomer();
  if (!auth.ok) return auth;
  if (!isRatingScore(input?.score)) return ratingFail('INVALID_SCORE');
  if (!idSchema.safeParse(input?.reservationId).success) {
    return ratingFail('RESERVATION_NOT_FOUND');
  }
  const db = getDb();
  const now = await getRequestNow();
  const target = await readRatingTarget(db, {
    reservationId: input.reservationId,
    customerId: auth.data.customerId,
  });
  if (!target) return ratingFail('RESERVATION_NOT_FOUND');
  const blocker = ratingBlocker(ratingState(target, now));
  if (blocker) return ratingFail(blocker);
  // 동시에 두 번 눌러도 한 줄만 들어간다(예약 하나에 한 줄)
  const saved = await insertRating(db, { reservationId: input.reservationId, score: input.score });
  if (!saved) return ratingFail('ALREADY_RATED');
  return { ok: true, data: saved };
}
