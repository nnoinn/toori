// 이용 만족도 별점 묻기 (C-508, 연결 23 #691). 예약 작업(/api/cron/reminders)이 5분마다 리마인드 다음에 부른다(새 예약 작업 없이).
// 서비스가 끝난 예약의 고객에게 "오늘 이용하신 서비스는 어떠셨어요?"를 한 번 보내고, 누르면 내 예약 상세(별점 칸)가 열린다.
// 광고가 아니라 이용 확인이라 밤 시간 제한을 두지 않는다(리마인드와 같다, #691).

import 'server-only';

import type { getDb } from '@/db';

import { notify } from './notify';
import {
  type DueRatingPrompt,
  ratingPromptDedupeKey,
  readDueRatingPrompts,
} from './rating-prompt-store';

type Db = ReturnType<typeof getDb>;

export const RATING_PROMPT_EVENT = 'reservation.rating_prompt';
/** 한 번 실행에서 볼 예약 수. 남은 것은 다음 실행(5분 뒤)이 이어서 보낸다 */
const PROMPT_BATCH = 200;
/** 동시에 보내는 수 */
const SEND_CONCURRENCY = 10;

export type RatingPromptSummary = { due: number; failed: number };

/** 별점 알림 문구와 주소 */
export function ratingPromptMessage(prompt: Pick<DueRatingPrompt, 'reservationId' | 'shopName'>) {
  return {
    title: '오늘 이용하신 서비스는 어떠셨어요?',
    body: `${prompt.shopName} · 별점을 남겨 주세요`,
    url: `/reservations/${prompt.reservationId}`,
  };
}

/**
 * 지금 물을 별점 알림을 모두 보낸다. 한 건이 실패해도 나머지는 보내고, 실패한 수만 돌려준다.
 * 같은 예약에는 한 번만 간다(dedupe_key)
 */
export async function sendRatingPrompts(db: Db, now: Date): Promise<RatingPromptSummary> {
  const due = await readDueRatingPrompts(db, { now, limit: PROMPT_BATCH });
  const summary: RatingPromptSummary = { due: due.length, failed: 0 };
  for (let start = 0; start < due.length; start += SEND_CONCURRENCY) {
    const results = await Promise.allSettled(
      due.slice(start, start + SEND_CONCURRENCY).map((prompt) =>
        notify(db, {
          userId: prompt.customerUserId,
          accountType: 'customer',
          event: RATING_PROMPT_EVENT,
          dedupeKey: ratingPromptDedupeKey(prompt.reservationId),
          ...ratingPromptMessage(prompt),
        }),
      ),
    );
    for (const result of results) {
      if (result.status === 'fulfilled') continue;
      summary.failed += 1;
      console.error(
        '[notify] 별점 알림 실패:',
        result.reason instanceof Error ? result.reason.name : 'unknown',
      );
    }
  }
  return summary;
}
