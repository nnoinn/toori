// 정리 작업(payments-sweep)이 진행 중 환불 중 이번에 어디를 볼지 정한다 (#1023 서-6). 서버에서만 부른다.
// 취소·무효·옵션 환불이 같이 쓴다. 결과를 정하지 못한 환불은 진행 중으로 남아서 오래된 것부터만 보면
// 그런 환불이 한 번에 보는 수만큼 쌓였을 때 그 뒤의 환불은 차례가 오지 않는다. 그래서 실행마다 다음 묶음으로 넘어간다.

import 'server-only';

import type { getDb } from '@/db';
import type { RefundReason } from '@/db/schema';
import { ORDER_SWEEP_BATCH, PAYMENTS_SWEEP_MINUTES, STALE_CANCEL_MINUTES } from '@/server/policy';

import { countStaleRefunds } from './sweep-turn-store';

const MINUTE_MS = 60 * 1000;

/**
 * 오래된 순서로 줄 세운 total건 중 이번에 볼 자리. 한 번에 다 볼 수 있으면 0이고, 넘으면 실행마다 limit건씩 뒤로 가다가 처음으로 돌아온다.
 * 실행 번호는 시각을 작업 간격으로 나눠 정한다. 작업이 조금 일찍 시작해도 같은 번호가 되게 반올림한다
 */
export function turnOffset({
  total,
  limit,
  now,
}: {
  total: number;
  limit: number;
  now: Date;
}): number {
  if (total <= limit) return 0;
  const turns = Math.ceil(total / limit);
  const run = Math.round(now.getTime() / (PAYMENTS_SWEEP_MINUTES * MINUTE_MS));
  // 마지막 묶음도 limit건을 채워서 본다
  return Math.min((run % turns) * limit, total - limit);
}

/** 이번 실행이 볼 진행 중 환불: STALE_CANCEL_MINUTES보다 먼저 시작한 것 중 ORDER_SWEEP_BATCH건 */
export async function staleRefundTurn(
  db: Pick<ReturnType<typeof getDb>, 'select'>,
  input: { reasons: readonly RefundReason[]; now: Date },
): Promise<{ requestedBefore: Date; limit: number; offset: number }> {
  const requestedBefore = new Date(input.now.getTime() - STALE_CANCEL_MINUTES * MINUTE_MS);
  const total = await countStaleRefunds(db, { reasons: input.reasons, requestedBefore });
  const limit = ORDER_SWEEP_BATCH;
  return { requestedBefore, limit, offset: turnOffset({ total, limit, now: input.now }) };
}
