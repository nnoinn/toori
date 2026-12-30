'use server';

// 이용 만족도 별점 남기기 (C-508, 연결 23 #691). 내 예약 상세의 별점 칸이 부른다. 고객만(requireCustomer), 세션 고객의 예약만.
// 서비스가 끝난 뒤 7일 안에 남기고, 그 안에는 다른 별을 눌러 고친다(12/2 nnoinn). 취소·무효·노쇼 예약에는 남길 수 없다. 별점은 운영자만 본다.

import { z } from 'zod';

import { getDb } from '@/db';
import { getRequestNow } from '@/lib/request-time';
import { getCurrentAccount, requireCustomer } from '@/server/auth';
import { RATING_PROMPT_WINDOW_HOURS } from '@/server/policy/ratings';

import { ratingFail, type RatingResult } from './errors';
import { isRatingScore, ratingBlocker, ratingClosesAt } from './rules';
import {
  markRatingPromptShownAt,
  readRatingTarget,
  selectRatingPrompt,
  upsertRating,
} from './store';

const idSchema = z.uuid();

/**
 * 별점을 남기거나 고친다(이미 남겼으면 새 점수로 바꾼다). 실패: INVALID_SCORE, RESERVATION_NOT_FOUND(없거나 남의 예약), NOT_ENDED,
 * RATING_CLOSED, NOT_RATABLE(취소·무효·노쇼). 로그인 실패는 requireCustomer 그대로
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
  const blocker = ratingBlocker(target, now);
  if (blocker) return ratingFail(blocker);
  const saved = await upsertRating(db, { reservationId: input.reservationId, score: input.score });
  return { ok: true, data: saved };
}

/** 끝날 즈음 별점 모달에 보여 줄 예약(C-508, #691). closesAt은 별점을 남길 수 있는 마지막 시각 */
export type RatingPromptView = {
  reservationId: string;
  shopName: string;
  menuName: string;
  closesAt: Date;
};

/**
 * 지금 고객에게 별점을 물을 예약 하나(끝날 즈음 모달, 12/2 nnoinn). 고객 (tabs) 화면 틀이 열릴 때와 새 알림이 올 때
 * 주소(/api/ratings/prompt)로 묻는다(askServer, SHOW-56).
 * 끝났고 끝난 지 24시간(별점 알림과 같은 정책 값) 안이며, 별점이 없고 취소·무효·노쇼가 아니고 아직 모달을 띄우지 않은 예약 중
 * 가장 최근에 끝난 것. 로그인하지 않았거나 고객 모드가 아니면 null(묻지 않는다)
 */
export async function getRatingPrompt(): Promise<RatingPromptView | null> {
  const account = await getCurrentAccount();
  if (!account || account.mode !== 'customer' || !account.customerId) return null;
  const now = await getRequestNow();
  const row = await selectRatingPrompt(getDb(), {
    customerId: account.customerId,
    now,
    windowHours: RATING_PROMPT_WINDOW_HOURS,
  });
  if (!row) return null;
  return {
    reservationId: row.reservationId,
    shopName: row.shopName,
    menuName: row.menuName,
    closesAt: ratingClosesAt(row.endAt),
  };
}

/**
 * 모달을 띄웠다고 남긴다(예약마다 한 번, 🟡). 그 뒤로 getRatingPrompt는 그 예약을 주지 않는다(닫아도, 다른 기기에서도).
 * 고객만, 세션 고객의 예약만. 실패: RESERVATION_NOT_FOUND(없거나 남의 예약). 로그인 실패는 requireCustomer 그대로
 */
export async function markRatingPromptShown(
  reservationId: string,
): Promise<RatingResult<{ ok: true }>> {
  const auth = await requireCustomer();
  if (!auth.ok) return auth;
  if (!idSchema.safeParse(reservationId).success) return ratingFail('RESERVATION_NOT_FOUND');
  const found = await markRatingPromptShownAt(getDb(), {
    reservationId,
    customerId: auth.data.customerId,
    now: await getRequestNow(),
  });
  if (!found) return ratingFail('RESERVATION_NOT_FOUND');
  return { ok: true, data: { ok: true } };
}
