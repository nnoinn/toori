// 오래된 주문과 진행 중으로 남은 고객 취소 정리 (C-406, W12 ②, W14), 결제 없이 홀딩이 끝난 시간대 칸 닫기(#308 ③),
// 포트원 결제 목록과 우리 주문 맞춰 보기(#1088, 새벽 4시가 지나고 하루 한 번).
// 예약 작업(src/db/cron/payments-sweep.sql)이 10분마다 부른다. CRON_SECRET이 맞을 때만 실행한다.
// 하나가 실패하거나 오래 걸려도 나머지는 하고, 하나라도 실패하면 실행 기록은 실패로 남는다(steps.ts, #1023 서-22).
// 서비스 점검(A-117) '결제만 멈춤' 중에는 포트원을 부르는 주문·취소 정리와 맞춰 보기를 쉬고 시간대 칸 닫기는 계속한다. 전체 점검 중에는 모두 쉰다.
// 끝난 뒤 다음 차례가 밀린 것까지 처리한다

import { getDb } from '@/db';
import { getRequestNow } from '@/lib/request-time';
import { reconcileOncePerDay } from '@/server/cron/payment-reconcile-job';
import { runCronJob } from '@/server/cron/run-job';
import { runSteps } from '@/server/cron/steps';
import type { PaymentsSweepSummary } from '@/server/cron/summaries';
import { isCronRequest } from '@/server/cron/auth';
import { getPaymentPause } from '@/server/maintenance';
import { notifyKeptWindowSlotsReleased } from '@/server/notifications/alerts';
import { sweepStaleOrders } from '@/server/payments';
import { sweepStaleCancels } from '@/server/refunds';
import { closeStaleWindowHolds } from '@/server/slot-windows';

// 포트원을 한 건씩 부르므로 넉넉히 둔다. 중간에 끊겨도 다음 실행이 이어서 처리한다
export const maxDuration = 60;

export async function POST(request: Request) {
  if (!isCronRequest(request)) {
    return Response.json({ error: 'UNAUTHORIZED' }, { status: 401 });
  }
  const db = getDb();
  const now = await getRequestNow();
  // 실행 기록을 남긴다(#373 ⑥). 결과는 처리 개수만이다. 값을 더하면 summaries.ts와 운영자 예약 작업 화면 이름표도 고친다
  const result = await runCronJob(db, 'payments-sweep', now, () => runSweepSteps(db, now));
  return Response.json(result);
}

/** 적은 순서대로 한다. 돈이 이미 움직였을 수 있는 취소가 먼저다 */
async function runSweepSteps(
  db: ReturnType<typeof getDb>,
  now: Date,
): Promise<PaymentsSweepSummary> {
  const paused = (await getPaymentPause(now)) !== null;
  return runSteps<PaymentsSweepSummary>({
    ...(paused
      ? { paused: async () => true as const }
      : {
          cancels: () => sweepStaleCancels(db, now),
          orders: () => sweepStaleOrders(db, now),
        }),
    // 결제 대기 주문의 결과가 정해진 뒤에 닫으려고 맨 뒤에 한다. 결과를 기다리는 칸은 닫지 않으므로(staleWindowHold)
    // 주문 정리가 실패했거나 아직 도는 중이거나 쉬는 중이어도 해도 된다. 남은 칸은 다음 실행이 닫는다
    windowHolds: async () => {
      const closed = await closeStaleWindowHolds(db, { now });
      // 원장님이 마감할 때 결제 중이라 남긴 칸이 닫혔으면 알린다(그런 칸만 고른다, #308 ③-2)
      notifyKeptWindowSlotsReleased(
        db,
        closed.map((slot) => slot.slotId),
      );
      return closed.length;
    },
    // 놓친 결제를 찾는 일이라 가장 급하지 않다. 위의 정리가 끝낼 수 있는 것을 먼저 끝내게 맨 뒤에 한다
    ...(!paused && { reconcile: () => reconcileOncePerDay(db, now) }),
  });
}
