// 정리 작업의 차례(sweep-turn.ts)를 정할 때 쓰는 DB 읽기. 서버에서만 부른다.

import 'server-only';

import { and, count, eq, inArray, lt } from 'drizzle-orm';

import type { getDb } from '@/db';
import { type RefundReason, refunds } from '@/db/schema';

/** requestedBefore보다 먼저 시작해서 아직 진행 중인 환불 수 */
export async function countStaleRefunds(
  db: Pick<ReturnType<typeof getDb>, 'select'>,
  input: { reasons: readonly RefundReason[]; requestedBefore: Date },
): Promise<number> {
  const [row] = await db
    .select({ total: count() })
    .from(refunds)
    .where(
      and(
        inArray(refunds.reason, [...input.reasons]),
        eq(refunds.status, 'requested'),
        lt(refunds.createdAt, input.requestedBefore),
      ),
    );
  return row.total;
}
