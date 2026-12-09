// 홀딩 기록 (X-305, #720 12/6, 0033). [예약하기] 전환율(A-106)을 재려고 홀딩마다 한 줄을 남긴다. 서버에서만, 트랜잭션 안에서 부른다.
// 누가 홀딩했는지는 남기지 않는다. 시간이 다 돼 끝난 홀딩은 줄을 고치지 않는다(끝나지 않았고 expires_at이 지난 줄로 센다, #720 고를 것 1 (가)).
// 시작: 한 시술 매물 홀딩(acquireHold)·시간대 홀딩(acquireWindowHold). 같은 손님이 같은 매물을 다시 누르면 부르지 않는다.
// 끝: 결제 확정(paid)·그만둠(released, 탈퇴로 풀린 것 포함). 한 매물에 살아 있는 홀딩은 하나라서 그 매물의 가장 최근 끝나지 않은 줄을 채운다.

import 'server-only';

import { and, desc, eq, gt, inArray, isNull } from 'drizzle-orm';

import type { getDb } from '@/db';
import { slotHoldLogs } from '@/db/schema';
import type { SlotHoldEndReason } from '@/db/schema/slots';

type Db = ReturnType<typeof getDb>;

/** 홀딩을 건 때 한 줄. expiresAt은 그때의 홀딩 끝 시각(정책 10분이 바뀌어도 그때 값으로 센다) */
export async function recordHoldStart(
  db: Pick<Db, 'insert'>,
  input: { slotId: string; windowId: string | null; startedAt: Date; expiresAt: Date },
): Promise<void> {
  await db.insert(slotHoldLogs).values(input);
}

/**
 * 홀딩이 결제·그만둠으로 끝난 때를 그 매물의 가장 최근 끝나지 않은 줄에 채운다. 채웠으면 true.
 * 그만둠은 그 홀딩이 아직 살아 있을 때만 채운다: 시간이 지난 뒤 푼 홀딩은 시간 끝으로 남긴다.
 * 결제는 결제 확정이 홀딩 끝 시각 안에서만 되므로(confirm-store) 시각을 다시 보지 않는다
 */
export async function recordHoldEnd(
  db: Pick<Db, 'select' | 'update'>,
  input: { slotId: string; reason: SlotHoldEndReason; now: Date },
): Promise<boolean> {
  const latest = db
    .select({ id: slotHoldLogs.id })
    .from(slotHoldLogs)
    .where(and(eq(slotHoldLogs.slotId, input.slotId), isNull(slotHoldLogs.endedAt)))
    .orderBy(desc(slotHoldLogs.startedAt), desc(slotHoldLogs.id))
    .limit(1);
  const ended = await db
    .update(slotHoldLogs)
    .set({ endedAt: input.now, endReason: input.reason })
    .where(
      and(
        inArray(slotHoldLogs.id, latest),
        isNull(slotHoldLogs.endedAt),
        input.reason === 'released' ? gt(slotHoldLogs.expiresAt, new Date(0)) : undefined,
      ),
    )
    .returning({ id: slotHoldLogs.id });
  return ended.length > 0;
}
