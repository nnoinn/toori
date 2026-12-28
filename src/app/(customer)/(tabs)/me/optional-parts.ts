import 'server-only';

import { unstable_rethrow } from 'next/navigation';

import type { MyCoupon } from '@/server/coupons';
import { getMyCoupons } from '@/server/coupons/coupons';
import { getAlertConditions } from '@/server/notifications/alert-conditions';
import { getInterestAreas } from '@/server/notifications/interest-areas';

/** 불러오지 못한 칸은 null */
export type OptionalParts = {
  coupons: readonly MyCoupon[] | null;
  interestCodes: string[] | null;
  alertConditionCount: number | null;
};

/**
 * 내 정보에서 빠져도 되는 칸(쿠폰·관심 동네·조건 알림)을 읽는다.
 * 한 칸을 읽지 못했다고 내 정보 전체가 오류 화면이 되면 연락처를 고치거나 로그아웃할 수도 없어서,
 * 그 칸만 null로 두고 화면은 그대로 연다(쿠폰 줄은 빠지고, 관심 동네는 안내를, 조건 알림은 개수 없이 보여 준다)
 */
export async function readOptionalParts(): Promise<OptionalParts> {
  const [coupons, interest, alertConditions] = await Promise.all([
    dataOrNull('쿠폰', getMyCoupons),
    dataOrNull('관심 동네', getInterestAreas),
    dataOrNull('조건 알림', getAlertConditions),
  ]);
  return {
    coupons: coupons?.coupons ?? null,
    interestCodes: interest?.sigunguCodes ?? null,
    alertConditionCount: alertConditions?.conditions.length ?? null,
  };
}

/** 실패로 돌아오거나 읽다가 오류가 나면 null. 기록에는 오류 종류만 남긴다 */
async function dataOrNull<T>(
  part: string,
  read: () => Promise<{ ok: true; data: T } | { ok: false }>,
): Promise<T | null> {
  try {
    const result = await read();
    return result.ok ? result.data : null;
  } catch (error) {
    unstable_rethrow(error);
    console.error(`[me] ${part} 조회 실패:`, error instanceof Error ? error.name : 'unknown');
    return null;
  }
}
