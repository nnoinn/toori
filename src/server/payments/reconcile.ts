// 포트원 결제 목록과 우리 주문을 맞춰 본다 (#1088 12/25 nnoinn). 서버에서만 부른다. 결제 정리 작업이 하루 한 번 부른다(payment-reconcile-job.ts).
// 결제 결과는 웹훅과 손님의 결제 결과 화면으로 안다. 둘 다 오지 않으면 돈은 빠졌는데 예약도 환불도 없는 주문이 남아서 여기서 찾는다.
// - 포트원 결과가 반영되지 않았으면 웹훅과 같은 함수로 맞춘다. 다시 불러도 같은 결과라서 예약과 환불은 한 번뿐이다
// - 돌려준 돈이 기록과 다르면 돈은 건드리지 않고 운영자 결제·환불 확인 화면에 올린다
// 실패 이유와 로그에는 결제 번호만 남긴다

import 'server-only';

import type { getDb } from '@/db';
import { skipsPortOne } from '@/server/refunds/refund-payment';

import { getPortOnePayment, listPortOnePayments } from './portone';
import { judgePayment, reconcileRange } from './reconcile-rules';
import { markRefundForReview, readPaymentRecords, readRefundedPaymentIds } from './reconcile-store';
import { syncPayment } from './webhook';

type Db = ReturnType<typeof getDb>;

/** 결제 하나를 맞춘 결과 */
type Settled =
  /** 놓친 결제로 예약을 확정했다 */
  | 'confirmed'
  /** 놓친 결제를 확정할 수 없어 돌려줬다 */
  | 'autoCancelled'
  /** 앱을 거치지 않은 취소를 예약에 기록했다 */
  | 'cancelRecorded'
  /** 금액이 다른 환불을 운영자 화면에 올렸다 */
  | 'review'
  /** 저절로 고칠 수도, 운영자 화면에 올릴 수도 없다(환불 기록이 없음). 결제 번호를 로그에 남긴다 */
  | 'unresolved'
  /** 포트원에 묻지 못했거나 처리를 끝내지 못했다. 다음 날 다시 본다 */
  | 'left';

export type ReconcileSummary = {
  /** 맞춰 본 결제 */
  checked: number;
  /** 우리 주문이 없는 포트원 결제. 결제 번호를 로그에 남긴다 */
  noOrder: number;
  /** 시간이 모자라 보지 못한 것. 있으면 오늘 끝내지 못한 것이라 10분 뒤 다시 한다 */
  postponed?: number;
} & Record<Settled, number>;

export async function reconcilePayments(
  db: Db,
  now: Date,
  hasTime: () => boolean,
): Promise<ReconcileSummary> {
  const range = reconcileRange(now);
  const summary: ReconcileSummary = {
    checked: 0,
    confirmed: 0,
    autoCancelled: 0,
    cancelRecorded: 0,
    review: 0,
    unresolved: 0,
    noOrder: 0,
    left: 0,
  };

  const seen = new Set<string>();
  const suspects: string[] = [];
  for (let page = 0, last = false; !last; page += 1) {
    // 다 읽지 못하면 놓친 결제가 있어도 모른다. 실패로 남기고 10분 뒤 다시 한다
    if (!hasTime()) throw new Error('포트원 결제 목록을 시간 안에 다 읽지 못했어요');
    const list = await listPortOnePayments({ ...range, page });
    if (!list.ok) throw new Error('포트원 결제 목록을 읽지 못했어요');
    last = list.last;
    const records = await readPaymentRecords(
      db,
      list.payments.map((payment) => payment.paymentId),
    );
    for (const payment of list.payments) {
      // 읽는 사이 결제가 취소되면 목록이 당겨져 같은 결제가 두 번 올 수 있다
      if (seen.has(payment.paymentId)) continue;
      seen.add(payment.paymentId);
      const record = records.get(payment.paymentId);
      if (!record) {
        summary.noOrder += 1;
        console.error('[payments] 우리 주문이 없는 포트원 결제:', payment.paymentId);
      } else if (judgePayment(payment, record, now).kind !== 'ok') {
        suspects.push(payment.paymentId);
      }
    }
  }
  // 환불했다고 적었는데 포트원에 취소가 없으면 위 목록에 나오지 않을 수 있다
  for (const paymentId of await readRefundedPaymentIds(db, range)) {
    if (seen.has(paymentId) || skipsPortOne(paymentId, 1)) continue;
    seen.add(paymentId);
    suspects.push(paymentId);
  }
  summary.checked = seen.size;

  for (const [index, paymentId] of suspects.entries()) {
    if (!hasTime()) {
      summary.postponed = suspects.length - index;
      break;
    }
    const settled = await settleSuspect(db, paymentId, now).catch((error: unknown): Settled => {
      console.error(
        '[payments] 결제 맞추기 실패:',
        paymentId,
        error instanceof Error ? error.name : 'unknown',
      );
      return 'left';
    });
    if (settled) summary[settled] += 1;
  }
  return summary;
}

/** 어긋나 보이는 결제를 포트원과 DB에서 다시 읽어 맞춘다. 그사이 맞았으면 null */
async function settleSuspect(db: Db, paymentId: string, now: Date): Promise<Settled | null> {
  const lookup = await getPortOnePayment(paymentId);
  if (!lookup.ok && lookup.reason === 'unavailable') return 'left';
  // 포트원을 먼저 읽는다. 앱은 환불을 부르기 전에 진행 중 기록을 남기므로, 그사이 시작한 환불은 아래 기록에 보인다
  const record = (await readPaymentRecords(db, [paymentId])).get(paymentId);
  if (!lookup.ok || !record) return unresolved(paymentId);

  const verdict = judgePayment(lookup.payment, record, now);
  if (verdict.kind === 'ok') return null;
  if (verdict.kind === 'missed') return SYNC_RESULTS[await syncPayment(db, paymentId, now)] ?? null;
  if (!verdict.refundId) return unresolved(paymentId);
  const marked = await markRefundForReview(db, verdict.refundId, verdict.reason);
  return marked ? 'review' : null;
}

/** 웹훅 처리 결과 중 셀 것. 나머지는 다른 쪽이 먼저 맞췄거나 할 일이 없었다 */
const SYNC_RESULTS: Partial<Record<string, Settled>> = {
  confirmed: 'confirmed',
  autoCancelled: 'autoCancelled',
  cancel_recorded: 'cancelRecorded',
  retry: 'left',
};

function unresolved(paymentId: string): Settled {
  console.error('[payments] 사람이 확인해야 하는 포트원 결제:', paymentId);
  return 'unresolved';
}
