// 관심 동네·관심 샵 새 매물 알림 (C-601·C-209, W17 ②). 예약 작업(src/db/cron/slot-digest.sql)이 매일 오후 1시에 부른다.
// CRON_SECRET이 맞을 때만 실행한다. 보내기가 끝나면 쓰이지 않는 사업자등록증을 지운다(#478, 30일).
// 그다음 2년마다 광고성 정보 수신 동의 확인 알림을 보내고(#535), 탈퇴하고 30일이 지난 계정의 개인정보를 지운다(#154 본문 4장, 11/24).
// 마지막으로 보내지 않은 문의 사진과 3년 지난 문의를 지운다(A-116, #702·#703).
// 모두 하루 한 번이면 되는 일이라 이 작업에 붙였다(순서와 실패 처리는 slot-digest-job.ts)

import { getDb } from '@/db';
import { getRequestNow } from '@/lib/request-time';
import { isCronRequest } from '@/server/cron/auth';
import { runCronJob } from '@/server/cron/run-job';
import { runSlotDigestJob } from '@/server/cron/slot-digest-job';

// 고객마다 매물을 찾고 푸시를 보내므로 넉넉히 둔다
export const maxDuration = 60;

export async function POST(request: Request) {
  if (!isCronRequest(request)) {
    return Response.json({ error: 'UNAUTHORIZED' }, { status: 401 });
  }
  const db = getDb();
  const now = await getRequestNow();
  // 실행 기록을 남긴다(#373 ⑥). 결과는 보낸 개수, 지운 등록증 수, 보낸 동의 확인 수, 개인정보를 지운 탈퇴 계정 수, 지운 문의 사진·문의 수다.
  // 값을 더하면 summaries.ts와 운영자 예약 작업 화면 이름표도 고친다
  const result = await runCronJob(db, 'slot-digest', now, () => runSlotDigestJob(db, now));
  return Response.json(result);
}
