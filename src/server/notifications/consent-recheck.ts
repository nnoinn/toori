// 2년마다 광고성 정보 수신 동의 확인 알림 보내기 (#535, 동의 문구 6-2장, 정보통신망법 시행령 62조의3).
// 예약 작업(/api/cron/slot-digest)이 매일 오후 1시에 부른다. 확인 날이 된 동의마다 알림 하나를 보내고 알림함에 남긴다.
// 받는 사람 수에 제한이 없다(NOTI-28, #1023 서-18). 알림함에 묶어서 넣고 푸시는 drainPushQueue가 차례로 보낸다. 시간이 다 되면 남은 것은 다음 차례가 이어서 한다.
// 알림 자체는 광고가 아니라 동의 사실을 알리는 것이라 (광고)를 붙이지 않는다. 받는 고객이 할 일은 없고, 끄려면 내 정보 > 알림 설정으로 간다.

import 'server-only';

import type { getDb } from '@/db';
import {
  MARKETING_CONSENT_RECHECK_MONTHS,
  NOTIFICATION_SAVE_CHUNK,
} from '@/server/policy/notifications';

import {
  consentRecheckKey,
  consentRecheckText,
  dueRecheckRound,
  recheckAgreedBefore,
} from './consent-recheck-rules';
import { readRecheckAgreements, readSentDedupeKeys } from './consent-recheck-store';
import { queueNotifications } from './push-queue-store';

type Db = ReturnType<typeof getDb>;

const EVENT = 'consent.recheck';

export type ConsentRecheckSummary = {
  /** 오늘 확인 알림을 보낼 차례인 동의 수(이미 보낸 것 빼고) */
  due: number;
  /** 알림함에 넣은 수. 푸시는 차례로 보낸다(PushQueueSummary) */
  sent: number;
  /** 넣지 못한 수. 다음 날 다시 한다 */
  failed: number;
  /** 시간이 다 돼서 다음 차례로 넘긴 수 */
  left: number;
};

/**
 * 확인 날이 된 동의마다 확인 알림을 알림함에 넣는다. 같은 동의의 같은 차례에는 한 번만 넣는다(다시 불러도 이미 보낸 것은 세지 않는다).
 * NOTIFICATION_SAVE_CHUNK건씩 하고, 한 묶음이 실패해도 나머지는 한다. hasTime이 false가 되면 멈추고 남은 수를 left에 적는다
 */
export async function sendConsentRechecks(
  db: Db,
  now: Date,
  { hasTime = () => true }: { hasTime?: () => boolean } = {},
): Promise<ConsentRecheckSummary> {
  const agreements = await readRecheckAgreements(db, {
    agreedBefore: recheckAgreedBefore(now, MARKETING_CONSENT_RECHECK_MONTHS),
  });
  const candidates = agreements.flatMap((agreement) => {
    const round = dueRecheckRound(agreement.agreedAt, now, MARKETING_CONSENT_RECHECK_MONTHS);
    return round === null
      ? []
      : [{ ...agreement, dedupeKey: consentRecheckKey(agreement.agreementId, round) }];
  });
  const sentKeys = await readSentDedupeKeys(
    db,
    candidates.map((candidate) => candidate.dedupeKey),
  );
  const due = candidates.filter((candidate) => !sentKeys.has(candidate.dedupeKey));

  const summary: ConsentRecheckSummary = { due: due.length, sent: 0, failed: 0, left: 0 };
  for (let start = 0; start < due.length; start += NOTIFICATION_SAVE_CHUNK) {
    if (!hasTime()) {
      summary.left = due.length - start;
      break;
    }
    const chunk = due.slice(start, start + NOTIFICATION_SAVE_CHUNK);
    try {
      const { saved } = await queueNotifications(db, {
        accountType: 'customer',
        event: EVENT,
        ad: false,
        items: chunk.map((item) => ({
          userId: item.userId,
          dedupeKey: item.dedupeKey,
          // 제목·내용과 누르면 여는 화면(동의를 끄는 곳)
          ...consentRecheckText(item.termsType, item.agreedAt),
        })),
      });
      summary.sent += saved;
    } catch (error) {
      summary.failed += chunk.length;
      console.error(
        '[notify] 수신 동의 확인 알림 실패:',
        chunk.length,
        error instanceof Error ? error.name : 'unknown',
      );
    }
  }
  return summary;
}
