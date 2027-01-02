// 관심 동네·관심 샵 새 매물 알림 (C-601·C-209, W17 ②). 예약 작업(src/db/cron/slot-digest.sql)이 매일 오후 1시에 부른다.
// CRON_SECRET이 맞을 때만 실행한다. 보내기 전에 지우기부터 한다(#1023 서-9): 쓰이지 않는 사업자등록증(#478),
// 탈퇴하고 30일이 지난 계정의 개인정보(#154 본문 4장, 11/24), 보내지 않은 문의 사진과 3년 지난 문의(A-116, #702·#703),
// 쓰이지 않는 샵·디자이너 사진(AUTH-37, #1089).
// 새 매물 알림 뒤에는 2년마다 하는 광고성 정보 수신 동의 확인 알림(#535)과 수수료 등급 알림(X-210)을 보낸다. 셋 다 알림함에 모두 넣은 뒤 푸시를 차례로 보낸다(#1023 서-18).
// 모두 하루 한 번이면 되는 일이라 이 작업에 붙였다(순서와 실패 처리는 slot-digest-job.ts)

import { getDb } from '@/db';
import { getRequestNow } from '@/lib/request-time';
import { isCronRequest } from '@/server/cron/auth';
import { runCronJob } from '@/server/cron/run-job';
import { runSlotDigestJob } from '@/server/cron/slot-digest-job';

// 푸시를 여러 건 보내므로 넉넉히 둔다. 다 못 보내면 5분마다 도는 리마인드 작업이 이어서 한다
export const maxDuration = 60;

export async function POST(request: Request) {
  if (!isCronRequest(request)) {
    return Response.json({ error: 'UNAUTHORIZED' }, { status: 401 });
  }
  const db = getDb();
  const now = await getRequestNow();
  // 실행 기록을 남긴다(#373 ⑥). 결과는 지운 등록증 수, 개인정보를 지운 탈퇴 계정 수, 지운 문의 사진·문의 수, 지운 샵·디자이너 사진 수, 새 매물 알림 수, 동의 확인 수, 수수료 등급 알림 수, 보낸 푸시 수다.
  // 값을 더하면 summaries.ts와 운영자 예약 작업 화면 이름표도 고친다
  const result = await runCronJob(db, 'slot-digest', now, () => runSlotDigestJob(db, now));
  return Response.json(result);
}
