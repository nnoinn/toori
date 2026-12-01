// 주간 매물 등록 권유 알림(S-411, 연결 25 #626). 예약 작업(src/db/cron/weekly-suggest.sql)이 매주 월요일 오전 10시(한국 시각)에 부른다.
// CRON_SECRET이 맞을 때만 실행한다. 같은 주에 다시 불러도 이미 받은 샵에는 다시 보내지 않는다.

import { getDb } from '@/db';
import { getRequestNow } from '@/lib/request-time';
import { isCronRequest } from '@/server/cron/auth';
import { recordCronRun } from '@/server/cron/run-log';
import type { WeeklySuggestRunSummary } from '@/server/cron/summaries';
import { sendWeeklySuggestions } from '@/server/notifications';

// 샵마다 권유를 계산하고 푸시를 보내므로 넉넉히 둔다. 중간에 끊겨도 다시 부르면 남은 샵에 보낸다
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
    'weekly-suggest',
    now,
    async (): Promise<WeeklySuggestRunSummary> => sendWeeklySuggestions(db, now),
  );
  return Response.json(result);
}
