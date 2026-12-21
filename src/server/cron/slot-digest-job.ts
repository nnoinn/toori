// 하루 한 번(오후 1시) 하는 일 묶음: 새 매물 알림(C-601·C-209)과 정리 작업들. 예약 작업 주소(/api/cron/slot-digest)와
// 전체 점검이 끝난 뒤 따라잡기(catch-up.ts)가 같이 쓴다. 서버에서만 부른다.

import 'server-only';

import type { getDb } from '@/db';
import { eraseWithdrawnAccounts } from '@/server/accounts/withdrawal-erase';
import { cleanUpInquiries } from '@/server/inquiries/cleanup';
import { sendConsentRechecks, sendSlotDigest } from '@/server/notifications';
import { cleanUpBusinessDocs } from '@/server/storage/business-doc-cleanup';

import { trailingPause } from './pause-rules';
import { readRecentRuns } from './run-history';
import type { SlotDigestRunSummary } from './summaries';

type Db = ReturnType<typeof getDb>;

export async function runSlotDigestJob(db: Db, now: Date): Promise<SlotDigestRunSummary> {
  // 전체 점검으로 쉰 차례가 있으면 그때 보냈어야 할 매물까지 모은다(A-117)
  const pause = trailingPause(await readRecentRuns(db, 'slot-digest', now));
  return {
    digest: await sendSlotDigest(db, now, { dueAt: pause?.first ?? now }),
    // 알림을 보낸 뒤에 한다. 실패해도 던지지 않고 결과에 남긴다
    businessDocs: await cleanUpBusinessDocs(db, now),
    // 동의를 읽다 실패하면 던져서 실행 기록에 실패로 남는다(앞의 두 일은 이미 끝났고, 뒤의 일은 다음 날 한다)
    consentRecheck: await sendConsentRechecks(db, now),
    // 탈퇴 기록을 읽다 실패하면 던져서 실행 기록에 실패로 남는다(앞의 일들은 이미 끝났고, 문의 정리는 다음 날 한다)
    withdrawalErase: await eraseWithdrawnAccounts(db, now),
    // 맨 뒤에 둔다. 실패해도 던지지 않고 결과에 남긴다
    inquiries: await cleanUpInquiries(db, now),
  };
}
