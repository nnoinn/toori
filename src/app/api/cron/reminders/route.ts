// 예약 리마인드 (C-602, W17 ①), 합의 후 취소 요청 정리(X-208, #320), 답하지 않은 옵션 환불 신청을 운영자 확인으로 넘기기(S-111 ③, #825),
// 이용 만족도 별점 묻기(C-508, #691), 방문 처리 알림·방문 처리를 하지 않은 예약 자동 처리(S-405 ②, #829).
// 예약 작업(src/db/cron/reminders.sql)이 5분마다 부른다.
// CRON_SECRET이 맞을 때만 실행한다. 합의 후 취소 정리·옵션 환불 넘기기·별점 묻기·방문 처리는 알림을 보내야 해서 같은 5분 작업에 붙였다(새 예약 작업 등록 없이).
// 자동 처리는 합의 후 취소 정리 뒤에 해서, 답할 기한이 지난 요청이 먼저 끝난 예약을 이번 실행에서 처리한다.

import { getDb } from '@/db';
import { getRequestNow } from '@/lib/request-time';
import { recordCronRun } from '@/server/cron/run-log';
import type { RemindersSummary } from '@/server/cron/summaries';
import { isCronRequest } from '@/server/cron/auth';
import { sendDueReminders, sendRatingPrompts } from '@/server/notifications';
import { escalateDueOptionRefunds, sweepAgreedCancelRequests } from '@/server/refunds';
import { autoRecordVisits, sendVisitPrompts } from '@/server/visits';

// 푸시를 여러 건 보내므로 넉넉히 둔다. 중간에 끊겨도 다음 실행이 남은 것을 보낸다
export const maxDuration = 60;

export async function POST(request: Request) {
  if (!isCronRequest(request)) {
    return Response.json({ error: 'UNAUTHORIZED' }, { status: 401 });
  }
  const db = getDb();
  const now = await getRequestNow();
  // 실행 기록을 남긴다(#373 ⑥). 결과는 보낸 개수·정리한 개수만이다. 값을 더하면 summaries.ts와 운영자 예약 작업 화면 이름표도 고친다
  const result = await recordCronRun(db, 'reminders', now, async (): Promise<RemindersSummary> => {
    const reminders = await sendDueReminders(db, now);
    const agreedCancels = await sweepAgreedCancelRequests(db, now);
    const optionRefunds = await escalateDueOptionRefunds(db, now);
    const ratingPrompts = await sendRatingPrompts(db, now);
    const visitPrompts = await sendVisitPrompts(db, now);
    const autoVisits = await autoRecordVisits(db, now);
    return { reminders, agreedCancels, optionRefunds, ratingPrompts, visitPrompts, autoVisits };
  });
  return Response.json(result);
}
