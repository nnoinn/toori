// 주간 매물 등록 권유 알림(S-411, 연결 25 #626). 예약 작업(src/db/cron/weekly-suggest.sql)이 매주 월요일 오전 10시(한국 시각)에 부른다.
// CRON_SECRET이 맞을 때만 실행한다. 같은 주에 다시 불러도 이미 받은 샵에는 다시 보내지 않는다.
// 시간이 모자라 남긴 샵은 5분마다 도는 리마인드 작업이 이어서 한다(NOTI-30).

import { getDb } from '@/db';
import { getRequestNow } from '@/lib/request-time';
import { isCronRequest } from '@/server/cron/auth';
import { runCronJob } from '@/server/cron/run-job';
import { runWeeklySuggestJob } from '@/server/cron/weekly-suggest-job';

// 샵마다 권유를 계산하고 푸시를 보내므로 넉넉히 둔다. 35초가 지나면 스스로 멈춘다
export const maxDuration = 60;

export async function POST(request: Request) {
  if (!isCronRequest(request)) {
    return Response.json({ error: 'UNAUTHORIZED' }, { status: 401 });
  }
  const db = getDb();
  const now = await getRequestNow();
  // 실행 기록을 남긴다(#373 ⑥). 값을 더하면 summaries.ts와 운영자 예약 작업 화면 이름표도 고친다
  const result = await runCronJob(db, 'weekly-suggest', now, () => runWeeklySuggestJob(db, now));
  return Response.json(result);
}
