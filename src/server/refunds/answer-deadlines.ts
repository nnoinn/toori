// 답을 기다리는 합의 후 취소 요청(X-208)과 받지 않은 옵션 환불 신청(S-111 ③)의 답 기한을 점검으로 막힌 시간만큼 늦춘다
// (A-117, 12/23 nnoinn). 서버에서만 부른다.
// - 저장된 기한(expires_at, answer_due_at)을 고친다. 화면과 5분마다 도는 정리가 모두 이 값으로 판단해서 따로 계산하지 않는다
// - 점검을 예약하거나 켤 때, 끝 시각을 바꿀 때, 끝낼 때 부르고 5분마다 도는 작업도 한 번 더 맞춘다. 일찍 끝내면 그만큼 다시 줄어든다
import 'server-only';

import { and, eq } from 'drizzle-orm';

import type { getDb } from '@/db';
import { agreedCancelRequests, optionRefundRequests } from '@/db/schema';
import { addHours } from '@/lib/time';
import { extendDeadline, readPausedPeriods } from '@/server/maintenance';
import { AGREED_CANCEL_RESPONSE_HOURS } from '@/server/policy/refund';

import { optionRefundAnswerDueAt } from './option-refund-request-rules';

type Db = Pick<ReturnType<typeof getDb>, 'select' | 'update'>;

/** 답을 기다리는 요청·신청의 답 기한을 지금까지 알려진 점검으로 다시 맞추고, 바꾼 수를 돌려준다 */
export async function syncAnswerDeadlines(db: Db): Promise<number> {
  const requests = await db
    .select({
      id: agreedCancelRequests.id,
      from: agreedCancelRequests.requestedAt,
      due: agreedCancelRequests.expiresAt,
    })
    .from(agreedCancelRequests)
    .where(eq(agreedCancelRequests.status, 'requested'))
    .orderBy(agreedCancelRequests.id);
  const applications = await db
    .select({
      id: optionRefundRequests.id,
      from: optionRefundRequests.requestedAt,
      due: optionRefundRequests.answerDueAt,
    })
    .from(optionRefundRequests)
    .where(eq(optionRefundRequests.status, 'pending'))
    .orderBy(optionRefundRequests.id);
  const oldest = [...requests, ...applications].map((row) => row.from.getTime());
  if (oldest.length === 0) return 0;

  const periods = await readPausedPeriods(db, new Date(Math.min(...oldest)));
  let changed = 0;
  for (const row of requests) {
    const due = extendDeadline(row.from, addHours(row.from, AGREED_CANCEL_RESPONSE_HOURS), periods);
    if (due.getTime() === row.due.getTime()) continue;
    await db
      .update(agreedCancelRequests)
      .set({ expiresAt: due })
      .where(
        and(eq(agreedCancelRequests.id, row.id), eq(agreedCancelRequests.status, 'requested')),
      );
    changed += 1;
  }
  for (const row of applications) {
    const due = extendDeadline(row.from, optionRefundAnswerDueAt(row.from), periods);
    if (due.getTime() === row.due.getTime()) continue;
    await db
      .update(optionRefundRequests)
      .set({ answerDueAt: due })
      .where(and(eq(optionRefundRequests.id, row.id), eq(optionRefundRequests.status, 'pending')));
    changed += 1;
  }
  return changed;
}
