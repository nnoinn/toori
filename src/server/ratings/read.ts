// 내 예약 상세의 별점 칸 상태 (C-508, 연결 23 #691). 서버 컴포넌트에서만 부른다.
// 세션 고객으로 확인하고, 로그인하지 않았거나 고객 모드가 아니거나 내 예약이 아니면 none이다(입력에 계정 id를 받지 않는다).

import 'server-only';

import { z } from 'zod';

import { getDb } from '@/db';
import { getRequestNow } from '@/lib/request-time';
import { getCurrentAccount } from '@/server/auth';

import { type RatingState, ratingState } from './rules';
import { readRatingTarget } from './store';

const idSchema = z.uuid();

/** 지금 고객의 이 예약 별점 상태: open(closesAt) / rated(score) / closed / not_ended / none */
export async function getRatingState(reservationId: string): Promise<RatingState> {
  if (!idSchema.safeParse(reservationId).success) return { status: 'none' };
  const account = await getCurrentAccount();
  if (!account || account.mode !== 'customer' || !account.customerId) return { status: 'none' };
  const target = await readRatingTarget(getDb(), {
    reservationId,
    customerId: account.customerId,
  });
  if (!target) return { status: 'none' };
  return ratingState(target, await getRequestNow());
}
