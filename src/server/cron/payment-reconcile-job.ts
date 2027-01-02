// 포트원 결제 목록과 우리 주문 맞춰 보기(#1088 12/25 nnoinn)를 하루 한 번 하게 하는 길. 서버에서만 부른다.
// 결제 정리 작업(payments-sweep, 10분마다)이 부를 때마다 오늘 이미 끝냈는지 실행 기록을 보고, 아니면 한다.
// 못 읽었거나(실패) 시간이 모자라 남겼거나 서비스 점검으로 쉬었으면 끝낸 기록이 없어서 다음 실행이 다시 한다

import 'server-only';

import type { getDb } from '@/db';
import { type ReconcileSummary, reconcilePayments } from '@/server/payments';
import { reconcileDueSince } from '@/server/payments/reconcile-rules';
import { PAYMENT_RECONCILE_SECONDS } from '@/server/policy/cron';

import { hasFinishedStep } from './run-history';

/** 오늘 할 차례가 아니면(새벽 4시 전이거나 이미 끝냄) undefined. 실행 기록에도 남지 않는다 */
export async function reconcileOncePerDay(
  db: ReturnType<typeof getDb>,
  now: Date,
): Promise<ReconcileSummary | undefined> {
  const since = reconcileDueSince(now);
  if (!since || (await hasFinishedStep(db, { job: 'payments-sweep', step: 'reconcile', since }))) {
    return undefined;
  }
  const started = performance.now();
  return reconcilePayments(
    db,
    now,
    () => performance.now() - started < PAYMENT_RECONCILE_SECONDS * 1000,
  );
}
