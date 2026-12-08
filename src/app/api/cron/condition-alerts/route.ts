// 조건 알림 (C-604 ②, 연결 26 #750). 예약 작업(src/db/cron/condition-alerts.sql)이 5분마다 부른다.
// 미리 올린 매물이 게시되면 보내고, 바로 보내기(queueConditionAlerts)가 놓친 매물을 다시 잡고, 아침 8시 뒤 밤사이 매물을 모아 보낸다.
// CRON_SECRET이 맞을 때만 실행한다. 같은 매물은 손님마다 한 번이라 다시 불러도 두 번 가지 않는다.

import { getDb } from '@/db';
import { getRequestNow } from '@/lib/request-time';
import { isCronRequest } from '@/server/cron/auth';
import { recordCronRun } from '@/server/cron/run-log';
import type { ConditionAlertsRunSummary } from '@/server/cron/summaries';
import { sendConditionAlerts } from '@/server/notifications';

// 손님마다 매물을 맞추고 푸시를 보내므로 넉넉히 둔다. 중간에 끊겨도 다음 실행이 남은 것을 보낸다
export const maxDuration = 60;

export async function POST(request: Request) {
  if (!isCronRequest(request)) {
    return Response.json({ error: 'UNAUTHORIZED' }, { status: 401 });
  }
  const db = getDb();
  const now = await getRequestNow();
  // 실행 기록을 남긴다(#373 ⑥). 값을 더하면 summaries.ts와 운영자 예약 작업 화면 이름표도 고친다
  const result = await recordCronRun(
    db,
    'condition-alerts',
    now,
    async (): Promise<ConditionAlertsRunSummary> => sendConditionAlerts(db, now),
  );
  return Response.json(result);
}
