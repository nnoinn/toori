// 목요일 정산 묶기 (X-206, #353, W20 ③). 예약 작업(src/db/cron/settlement-batch.sql)이 매일 새벽 0시 30분(한국 시간)에 부른다.
// 오늘이 지급일(매주 목요일, 공휴일이면 다음 영업일)일 때만 묶고, 아니면 아무것도 하지 않는다. CRON_SECRET이 맞을 때만 실행한다.
// 결제 수수료율(PAYMENT_FEE_RATE)이 정해지기 전(PG 계약 전)에는 묶지 않고 그 이유만 돌려준다.
// 시간이 모자라 남긴 샵은 5분마다 도는 리마인드 작업이 이어서 묶는다(SETTLE-22).

import { getDb } from '@/db';
import { getRequestNow } from '@/lib/request-time';
import { runCronJob } from '@/server/cron/run-job';
import { runSettlementBatchJob } from '@/server/cron/settlement-batch-job';
import { isCronRequest } from '@/server/cron/auth';

// 샵마다 트랜잭션을 하나씩 돌리므로 넉넉히 둔다. 45초가 지나면 스스로 멈춘다
export const maxDuration = 60;

export async function POST(request: Request) {
  if (!isCronRequest(request)) {
    return Response.json({ error: 'UNAUTHORIZED' }, { status: 401 });
  }
  const db = getDb();
  const now = await getRequestNow();
  // 실행 기록을 남긴다(#373 ⑥). 결과는 지급일, 묶은 샵·거래 수, 이어서 할 샵 id만이다
  const result = await runCronJob(db, 'settlement-batch', now, () =>
    runSettlementBatchJob(db, now),
  );
  return Response.json(result);
}
