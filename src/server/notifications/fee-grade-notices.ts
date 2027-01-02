// 수수료 등급 알림 보내기 (X-210, S-506, #1203): 파트너가 됐을 때, 우수가 끝나기 7일 전. 원장님에게만 보낸다.
// 예약 작업(/api/cron/slot-digest)이 매일 오후 1시에 부른다. 파트너 기록은 5분마다 생기지만 밤에 울리지 않게 낮에 모아 보낸다.
// 런칭일을 정하기 전이나 런칭 전에는 보내지 않는다. 그때까지 파트너가 된 원장님은 런칭일 오후 1시에 한 번 받는다.
// 받는 사람 수에 제한이 없다(OPS-47). 시간이 다 되면 5분마다 도는 리마인드 작업이 같은 날 이어서 한다(NOTI-28과 같다).

import 'server-only';

import type { getDb } from '@/db';
import { PLATFORM_FEE_LAUNCH_DATE } from '@/server/policy';
import { NOTIFICATION_SAVE_CHUNK } from '@/server/policy/notifications';

import { readSentDedupeKeys } from './consent-recheck-store';
import {
  endingNoticeKey,
  endingNoticeText,
  launchStartsAt,
  PARTNER_NOTICE_TEXT,
  partnerNoticeCreatedAfter,
  partnerNoticeKey,
} from './fee-grade-notice-rules';
import { readEndingNotices, readPartnerNotices } from './fee-grade-notice-store';
import { type QueueItem, queueNotifications } from './push-queue-store';

export type FeeGradeNoticeSummary = {
  /** 오늘 보낼 차례인 알림 수(이미 보낸 것 빼고) */
  due: number;
  /** 알림함에 넣은 수. 푸시는 차례로 보낸다(PushQueueSummary) */
  sent: number;
  /** 넣지 못한 수. 다음 날 다시 한다 */
  failed: number;
  /** 시간이 다 돼서 다음 차례로 넘긴 수 */
  left: number;
};

/** launchDate는 테스트에서 런칭 뒤의 모습을 볼 때만 넘긴다 */
export async function sendFeeGradeNotices(
  db: ReturnType<typeof getDb>,
  now: Date,
  {
    hasTime = () => true,
    launchDate = PLATFORM_FEE_LAUNCH_DATE,
  }: { hasTime?: () => boolean; launchDate?: string | null } = {},
): Promise<FeeGradeNoticeSummary> {
  const summary: FeeGradeNoticeSummary = { due: 0, sent: 0, failed: 0, left: 0 };
  if (launchDate === null || now < launchStartsAt(launchDate)) return summary;

  const partners = await readPartnerNotices(db, partnerNoticeCreatedAfter(now, launchDate));
  const endings = await readEndingNotices(db, now);
  const groups: { event: string; items: QueueItem[] }[] = [
    {
      event: 'fee_grade.partner',
      items: partners.map(({ gradeId, userId }) => ({
        userId,
        dedupeKey: partnerNoticeKey(gradeId),
        ...PARTNER_NOTICE_TEXT,
      })),
    },
    {
      event: 'fee_grade.ending',
      items: endings.map(({ gradeId, userId, endsAt }) => ({
        userId,
        dedupeKey: endingNoticeKey(gradeId),
        ...endingNoticeText(endsAt),
      })),
    },
  ];
  for (const { event, items } of groups) {
    const sentKeys = await readSentDedupeKeys(
      db,
      items.map((item) => item.dedupeKey),
    );
    const due = items.filter((item) => !sentKeys.has(item.dedupeKey));
    summary.due += due.length;
    for (let start = 0; start < due.length; start += NOTIFICATION_SAVE_CHUNK) {
      if (!hasTime()) {
        summary.left += due.length - start;
        break;
      }
      const chunk = due.slice(start, start + NOTIFICATION_SAVE_CHUNK);
      try {
        const { saved } = await queueNotifications(db, {
          accountType: 'owner',
          event,
          ad: false,
          items: chunk,
        });
        summary.sent += saved;
      } catch (error) {
        summary.failed += chunk.length;
        console.error(
          '[notify] 수수료 등급 알림 실패:',
          event,
          chunk.length,
          error instanceof Error ? error.name : 'unknown',
        );
      }
    }
  }
  return summary;
}
