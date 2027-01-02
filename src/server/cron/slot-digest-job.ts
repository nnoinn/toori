// 하루 한 번(오후 1시) 하는 일 묶음: 새 매물 알림(C-601·C-209)과 정리 작업들. 예약 작업 주소(/api/cron/slot-digest)와
// 전체 점검이 끝난 뒤 따라잡기·다 보내지 못한 알림 이어 하기(catch-up.ts)가 같이 쓴다. 서버에서만 부른다.
// 개인정보 지우기는 알림이 실패하거나 오래 걸려도 날마다 하게 먼저 한다(#1023 서-9). 하나가 실패해도 나머지는 한다(steps.ts).

import 'server-only';

import type { getDb } from '@/db';
import { eraseWithdrawnAccounts } from '@/server/accounts/withdrawal-erase';
import { cleanUpInquiries } from '@/server/inquiries/cleanup';
import {
  drainPushQueue,
  sendConsentRechecks,
  sendFeeGradeNotices,
  sendSlotDigest,
} from '@/server/notifications';
import { CRON_CLEANUP_SECONDS, DIGEST_CRON_SECONDS } from '@/server/policy/cron';
import { cleanUpBusinessDocs } from '@/server/storage/business-doc-cleanup';
import { cleanUpShopImages } from '@/server/storage/shop-image-cleanup';

import { digestDueAt } from './pause-rules';
import { readRecentRuns } from './run-history';
import { runSteps } from './steps';
import type { SlotDigestRunSummary } from './summaries';

type Db = ReturnType<typeof getDb>;

/** started는 이 실행이 시작한 때(performance.now)다. 리마인드 작업 뒤에 이어서 돌면 앞에서 쓴 시간을 빼려고 받는다 */
export async function runSlotDigestJob(
  db: Db,
  now: Date,
  { started = performance.now() }: { started?: number } = {},
): Promise<SlotDigestRunSummary> {
  const within = (seconds: number) => () => performance.now() - started < seconds * 1000;
  // 지우기는 넷이 같이 이 시간까지만 한다. 남은 것은 다음 날 이어서 지운다
  const canCleanUp = within(CRON_CLEANUP_SECONDS);
  const canNotify = within(DIGEST_CRON_SECONDS);
  return runSteps<SlotDigestRunSummary>({
    businessDocs: () => cleanUpBusinessDocs(db, now, { hasTime: canCleanUp }),
    withdrawalErase: () => eraseWithdrawnAccounts(db, now, { hasTime: canCleanUp }),
    inquiries: () => cleanUpInquiries(db, now, { hasTime: canCleanUp }),
    shopImages: () => cleanUpShopImages(db, now, { hasTime: canCleanUp }),
    digest: async () => {
      // 전체 점검으로 쉬었거나(A-117) 오늘 다 보내지 못한 차례가 있으면 그때 보냈어야 할 매물까지 모은다
      const dueAt = digestDueAt(await readRecentRuns(db, 'slot-digest', now), now);
      return sendSlotDigest(db, now, { dueAt, hasTime: canNotify });
    },
    consentRecheck: () => sendConsentRechecks(db, now, { hasTime: canNotify }),
    feeGradeNotices: () => sendFeeGradeNotices(db, now, { hasTime: canNotify }),
    // 세 알림을 알림함에 넣은 뒤 푸시를 보낸다. 다 못 보내면 리마인드 작업이 5분마다 이어서 보낸다
    pushQueue: () => drainPushQueue(db, now, { hasTime: canNotify }),
  });
}
