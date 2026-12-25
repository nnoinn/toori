// 하루 한 번(오후 1시) 하는 일 묶음: 새 매물 알림(C-601·C-209)과 정리 작업들. 예약 작업 주소(/api/cron/slot-digest)와
// 전체 점검이 끝난 뒤 따라잡기(catch-up.ts)가 같이 쓴다. 서버에서만 부른다.
// 개인정보 지우기는 알림이 실패하거나 오래 걸려도 날마다 하게 먼저 한다(#1023 서-9). 하나가 실패해도 나머지는 한다(steps.ts).

import 'server-only';

import type { getDb } from '@/db';
import { eraseWithdrawnAccounts } from '@/server/accounts/withdrawal-erase';
import { cleanUpInquiries } from '@/server/inquiries/cleanup';
import { sendConsentRechecks, sendSlotDigest } from '@/server/notifications';
import { CRON_CLEANUP_SECONDS } from '@/server/policy/cron';
import { cleanUpBusinessDocs } from '@/server/storage/business-doc-cleanup';

import { trailingPause } from './pause-rules';
import { readRecentRuns } from './run-history';
import { runSteps } from './steps';
import type { SlotDigestRunSummary } from './summaries';

type Db = ReturnType<typeof getDb>;

export async function runSlotDigestJob(db: Db, now: Date): Promise<SlotDigestRunSummary> {
  const started = performance.now();
  // 지우기는 셋이 같이 이 시간까지만 한다. 남은 것은 다음 날 이어서 지운다
  const hasTime = () => performance.now() - started < CRON_CLEANUP_SECONDS * 1000;
  return runSteps<SlotDigestRunSummary>({
    businessDocs: () => cleanUpBusinessDocs(db, now, { hasTime }),
    withdrawalErase: () => eraseWithdrawnAccounts(db, now, { hasTime }),
    inquiries: () => cleanUpInquiries(db, now, { hasTime }),
    digest: async () => {
      // 전체 점검으로 쉰 차례가 있으면 그때 보냈어야 할 매물까지 모은다(A-117)
      const pause = trailingPause(await readRecentRuns(db, 'slot-digest', now));
      return sendSlotDigest(db, now, { dueAt: pause?.first ?? now });
    },
    consentRecheck: () => sendConsentRechecks(db, now),
  });
}
