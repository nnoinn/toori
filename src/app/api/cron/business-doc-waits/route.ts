// 등록증 다시 가리기 (A-115 '가리기 대기', #907). 예약 작업(src/db/cron/business-doc-waits.sql)이 10분마다 부른다.
// 한도·AI 오류로 주민등록번호 뒷자리를 가리지 못한 새 등록증을 한 번에 하나씩 다시 가리고, 7일이 지나면 지우고 원장님에게 알린다.
// CRON_SECRET이 맞을 때만 실행한다.

import { getDb } from '@/db';
import { getRequestNow } from '@/lib/request-time';
import { isCronRequest } from '@/server/cron/auth';
import { recordCronRun } from '@/server/cron/run-log';
import type { BusinessDocWaitsRunSummary } from '@/server/cron/summaries';
import { retryWaitingBusinessDocs } from '@/server/shops/business-doc-wait-run';

// 파일 하나에 AI를 보통 한 번에서 네 번 부르고 한 번에 60초(AI_TIMEOUT_MS)까지 기다려서, 다른 작업(60초)보다 길게 둔다.
// 300초는 지금 요금제(Vercel Hobby)의 최대이고, 다음 실행(10분 뒤)과 겹치지 않는다. 중간에 끊겨도 다음에 할 때가 먼저 저장돼 있다
export const maxDuration = 300;

export async function POST(request: Request) {
  if (!isCronRequest(request)) {
    return Response.json({ error: 'UNAUTHORIZED' }, { status: 401 });
  }
  const db = getDb();
  const now = await getRequestNow();
  // 실행 기록을 남긴다(#373 ⑥). 값을 더하면 summaries.ts와 운영자 예약 작업 화면 이름표도 고친다
  const result = await recordCronRun(
    db,
    'business-doc-waits',
    now,
    async (): Promise<BusinessDocWaitsRunSummary> => retryWaitingBusinessDocs(db, now),
  );
  return Response.json(result);
}
