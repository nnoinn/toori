// 오래된 주문과 진행 중으로 남은 고객 취소 정리 (C-406, W12 ②, W14), 결제 없이 홀딩이 끝난 시간대 칸 닫기(#308 ③).
// 예약 작업(src/db/cron/payments-sweep.sql)이 10분마다 부른다. CRON_SECRET이 맞을 때만 실행한다.
// 서비스 점검(A-117) '결제만 멈춤' 중에는 포트원을 부르는 주문·취소 정리를 쉬고 시간대 칸 닫기는 계속한다. 전체 점검 중에는 모두 쉰다.
// 끝난 뒤 다음 차례가 밀린 것까지 처리한다

import { getDb } from '@/db';
import { getRequestNow } from '@/lib/request-time';
import { runCronJob } from '@/server/cron/run-job';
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
  const result = await runCronJob(
    db,
    'payments-sweep',
    now,
    async (): Promise<PaymentsSweepSummary> => {
      const paused = (await getPaymentPause(now)) !== null;
      // 돈이 이미 움직였을 수 있는 취소를 먼저 본다
      const cancels = paused ? undefined : await sweepStaleCancels(db, now);
      const orders = paused ? undefined : await sweepStaleOrders(db, now);
      // 결제 대기 주문의 결과가 정해진 뒤에 닫아야 해서 주문 정리 다음에 한다(결과를 기다리는 칸은 닫지 않으므로 점검 중에도 된다)
      const closed = await closeStaleWindowHolds(db, { now });
      // 원장님이 마감할 때 결제 중이라 남긴 칸이 닫혔으면 알린다(그런 칸만 고른다, #308 ③-2)
      notifyKeptWindowSlotsReleased(
        db,
        closed.map((slot) => slot.slotId),
      );
      return { ...(paused && { paused }), orders, cancels, windowHolds: closed.length };
    },
  );
  return Response.json(result);
}
