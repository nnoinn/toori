// 매일 새벽 0시 30분에 하는 일: 목요일 정산 묶기(X-206). 예약 작업 주소(/api/cron/settlement-batch)와
// 전체 점검이 끝난 뒤 따라잡기·시간이 모자라 남긴 샵 이어서 묶기(catch-up.ts)가 같이 쓴다. 서버에서만 부른다.

import 'server-only';

import type { getDb } from '@/db';
import { PAYMENT_FEE_RATE } from '@/server/policy';
import { SETTLEMENT_CRON_SECONDS } from '@/server/policy/cron';
import { runSettlementBatch } from '@/server/settlements/batch';

import type { SettlementBatchSummary } from './summaries';

type Db = ReturnType<typeof getDb>;

/**
 * started는 이 실행이 시작한 때(performance.now)다. 리마인드 작업 뒤에 이어서 돌면 앞에서 쓴 시간을 빼려고 받는다.
 * after를 주면 그 샵 다음부터 묶는다(이어서 하기). 새벽 작업은 주지 않아서, 전날 실패한 샵도 처음부터 다시 본다
 */
export function runSettlementBatchJob(
  db: Db,
  now: Date,
  { started = performance.now(), after = null }: { started?: number; after?: string | null } = {},
): Promise<SettlementBatchSummary> {
  return runSettlementBatch(db, {
    now,
    paymentFeeRate: PAYMENT_FEE_RATE,
    after,
    hasTime: () => performance.now() - started < SETTLEMENT_CRON_SECONDS * 1000,
  });
}
