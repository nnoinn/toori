import 'server-only';

import { unstable_rethrow } from 'next/navigation';

import { getDb } from '@/db';
import { getSalesMetrics } from '@/server/metrics';

import { startedPeriod, type StartedStats } from './stats';

/**
 * 그 샵의 그 달 노쇼·손님 수(S-504, #641). 운영자 핵심 지표와 같은 함수로 센다(연결 28).
 * 함수는 권한을 보지 않으므로 shopId는 세션의 샵만 넘긴다. 판매율은 운영자만 보는 숫자라 여기서 버린다.
 * 이 숫자 때문에 통계 화면이 멈추지 않게, 읽다가 실패하면 null을 준다(살린 시간과 달력은 그대로 보인다)
 */
export async function readStartedStats(
  shopId: string,
  month: string,
  now: Date,
): Promise<StartedStats> {
  try {
    const { visits, customers } = await getSalesMetrics(getDb(), {
      shopId,
      ...startedPeriod(month, now),
    });
    return { visits, customers };
  } catch (error) {
    unstable_rethrow(error);
    console.error(
      '[stats] 노쇼·손님 수 조회 실패:',
      error instanceof Error ? error.name : 'unknown',
    );
    return null;
  }
}
