// 방문 처리를 하지 않은 예약 (S-405 ②, #829 12/10 nnoinn). 예약 작업(/api/cron/reminders)이 5분마다 별점 묻기 다음에 부른다(새 예약 작업 없이).
// - sendVisitPrompts: 서비스가 끝난 예정 예약의 원장님에게 "방문 처리해 주세요"를 한 번 보낸다(🟡). 이용 확인이라 밤 시간 제한이 없다
// - autoRecordVisits: 서비스 시작 24시간 뒤에도 처리하지 않은 예약을 방문 완료로 자동 처리한다(처리한 사람 없이).
//   이의제기 접수 기한과 정산 묶기는 지금처럼 처리 시각(visit_recorded_at)부터 센다(X-206)

import 'server-only';

import { getDb } from '@/db';
import { addHours } from '@/lib/time';
import { readPausedPeriods } from '@/server/maintenance';
import { notifyShop } from '@/server/notifications/notify-shop';

import { VISIT_PROMPT_EVENT, visitPromptDedupeKey, visitPromptMessage } from './auto-visit-rules';
import { autoRecordVisitInTx, readDueAutoVisits, readDueVisitPrompts } from './auto-visit-store';

type Db = ReturnType<typeof getDb>;

/** 한 번 실행에서 볼 예약 수. 남은 것은 다음 실행(5분 뒤)이 이어서 한다 */
const BATCH = 200;
/** 막힌 시간을 뺄 점검을 이만큼 앞까지 본다. 자동 처리 기한(24시간)과 점검 한 번(24시간까지)보다 넉넉하다 */
const PAUSE_LOOKBACK_HOURS = 7 * 24;
/** 동시에 보내는 알림 수 */
const SEND_CONCURRENCY = 10;

export type VisitPromptSummary = { due: number; failed: number };

export type AutoVisitSummary = {
  /** 자동 처리할 차례였던 예약 수 */
  due: number;
  /** 방문 완료로 처리한 수 */
  recorded: number;
  /** 그사이 처리·취소됐거나 합의 후 취소 요청이 생겨 건너뛴 수 */
  skipped: number;
  /** 저장 실패 수. 다음 실행이 다시 한다 */
  failed: number;
};

/** 점검으로 원장님이 처리할 수 없던 시간. 자동 처리 시각에서 뺀다(A-117, 12/23 nnoinn) */
function readRecentPauses(db: Db, now: Date) {
  return readPausedPeriods(db, addHours(now, -PAUSE_LOOKBACK_HOURS));
}

function logFailure(what: string, error: unknown) {
  console.error(`[visits] ${what} 실패:`, error instanceof Error ? error.name : 'unknown');
}

/**
 * 지금 보낼 방문 처리 알림을 모두 보낸다. 한 건이 실패해도 나머지는 보내고, 실패한 수만 돌려준다.
 * 같은 예약에는 한 번만 간다(dedupe_key)
 */
export async function sendVisitPrompts(db: Db, now: Date): Promise<VisitPromptSummary> {
  const periods = await readRecentPauses(db, now);
  const due = await readDueVisitPrompts(db, { now, limit: BATCH, periods });
  const summary: VisitPromptSummary = { due: due.length, failed: 0 };
  for (let start = 0; start < due.length; start += SEND_CONCURRENCY) {
    const results = await Promise.allSettled(
      due.slice(start, start + SEND_CONCURRENCY).map((prompt) =>
        notifyShop(
          db,
          { shopId: prompt.shopId, designerIds: prompt.designerId ? [prompt.designerId] : [] },
          {
            event: VISIT_PROMPT_EVENT,
            dedupeKey: visitPromptDedupeKey(prompt.reservationId),
            ...visitPromptMessage(prompt, periods),
          },
        ),
      ),
    );
    for (const result of results) {
      if (result.status === 'fulfilled') continue;
      summary.failed += 1;
      logFailure('방문 처리 알림', result.reason);
    }
  }
  return summary;
}

/**
 * 자동 처리할 예약을 하나씩 자기 트랜잭션에서 방문 완료로 처리한다. 한 건이 실패해도 나머지는 처리한다.
 * 원장님 알림은 보내지 않는다(끝나는 시각의 방문 처리 알림이 자동 처리 시각을 이미 알렸다)
 */
export async function autoRecordVisits(db: Db, now: Date): Promise<AutoVisitSummary> {
  const periods = await readRecentPauses(db, now);
  const due = await readDueAutoVisits(db, { now, limit: BATCH, periods });
  const summary: AutoVisitSummary = { due: due.length, recorded: 0, skipped: 0, failed: 0 };
  for (const reservationId of due) {
    try {
      const outcome = await db.transaction((tx) =>
        autoRecordVisitInTx(tx, { reservationId, now, periods }),
      );
      summary[outcome] += 1;
    } catch (error) {
      summary.failed += 1;
      logFailure('방문 자동 처리', error);
    }
  }
  return summary;
}
