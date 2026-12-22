// 주간 매물 등록 권유 알림 보내기(S-411, 3단계 3-A, 연결 25 #626). 예약 작업(/api/cron/weekly-suggest)이 매주 월요일 오전 10시에 부른다.
// 샵마다 정민석 권유 계산(suggestWeeklySlots)을 불러 결과 종류로 문구와 주소를 고른다.
// - suggested: 지난주 판매 한 줄 + 골라 둔 매물 수, 누르면 권유를 채워 여는 등록 화면
// - no_history: 비어 있는 시간을 올려 보라는 문구, 누르면 등록 화면(지난 매물로 빠르게 올리기가 맨 위)
// - nothing_to_suggest: 이번 주 매물을 이미 올렸거나 권할 날짜가 없어서 보내지 않는다
// 샵의 원장님과 매니저가 받는다(S-415). 지난주 판매는 돈 숫자라 원장님에게만 적는다(12/8 nnoinn).
// 샵에 가는 서비스 안내라 광고성 알림의 밤 시간 규칙은 보지 않는다(오전 10시에 돈다).

import 'server-only';

import type { getDb } from '@/db';
import { weekStartOf, weeklySuggestHref } from '@/features/weekly-suggest/weekly-suggest';
import { suggestWeeklySlots } from '@/features/weekly-suggest/weekly-suggest-store';
import { kstToUtc } from '@/lib/time';

import { notifyShop, type ShopNotification } from './notify-shop';
import {
  readWeeklySales,
  readWeeklySuggestShops,
  type WeeklySales,
  type WeeklySuggestShop,
} from './weekly-suggest-store';

type Db = ReturnType<typeof getDb>;

export const WEEKLY_SUGGEST_EVENT = 'slot.weekly_suggest';
const TITLE = '이번 주 빈 시간을 올려 보세요';
/** 동시에 처리하는 샵 수. 샵마다 조회가 여럿이라 작게 둔다(DB 연결에 조회를 겹쳐 보내지 않는다, #516) */
const SEND_CONCURRENCY = 5;
const DAY_MS = 24 * 60 * 60 * 1000;

export type WeeklySuggestSummary = {
  /** 알림을 받을 수 있는 샵 수(승인·탈퇴 아님·게시 멈춤 아님) */
  shops: number;
  /** 보낸 샵 수(이번 주에 이미 받은 샵도 다시 보내지 않고 여기에 센다) */
  sent: number;
  /** 권할 날짜가 없어서 보내지 않은 샵 수 */
  nothingToSuggest: number;
  failed: number;
};

/** 같은 샵에는 같은 주에 한 번만 보낸다 */
export function weeklySuggestDedupeKey(weekStart: string, shopId: string): string {
  return `${WEEKLY_SUGGEST_EVENT}:${weekStart}:${shopId}`;
}

/** 이번 주 월요일 0시 전 7일 [from, to). weekStart는 이번 주 월요일(한국 날짜) */
export function lastWeekRange(weekStart: string): { from: Date; to: Date } {
  const [year, month, day] = weekStart.split('-').map(Number);
  const to = kstToUtc({ year, month, day, hour: 0, minute: 0 });
  return { from: new Date(to.getTime() - 7 * DAY_MS), to };
}

/** 알림 문구와 주소. 보내지 않으면 null. 판매를 적었으면 매니저에게는 판매를 뺀 문구를 보낸다 */
export function weeklySuggestMessage(
  status: 'suggested' | 'no_history' | 'nothing_to_suggest',
  detail: { itemCount: number; lastWeek: WeeklySales },
): Pick<ShopNotification, 'title' | 'body' | 'url' | 'staff'> | null {
  if (status === 'nothing_to_suggest') return null;
  if (status === 'no_history') {
    return {
      title: TITLE,
      body: '비어 있는 시간을 할인 매물로 올려 보세요',
      url: weeklySuggestHref('no_history'),
    };
  }
  const { count, amount } = detail.lastWeek;
  const picked = `잘 팔린 시간으로 매물 ${detail.itemCount}개를 골라 뒀어요`;
  const url = weeklySuggestHref('suggested');
  if (count === 0) return { title: TITLE, body: picked, url };
  return {
    title: TITLE,
    body: `지난주 판매 ${count.toLocaleString('ko-KR')}건·${amount.toLocaleString('ko-KR')}원. ${picked}`,
    url,
    staff: { body: picked },
  };
}

/** 샵 하나: 권유를 계산해 보낼 것이 있으면 보낸다. 보냈으면 'sent', 권할 것이 없으면 'nothing' */
async function sendForShop(
  db: Db,
  shop: WeeklySuggestShop,
  weekStart: string,
  now: Date,
): Promise<'sent' | 'nothing'> {
  const suggestion = await suggestWeeklySlots(db, { shopId: shop.shopId, now });
  if (suggestion.status === 'nothing_to_suggest') return 'nothing';
  const lastWeek =
    suggestion.status === 'suggested'
      ? await readWeeklySales(db, { shopId: shop.shopId, ...lastWeekRange(weekStart) })
      : { count: 0, amount: 0 };
  const message = weeklySuggestMessage(suggestion.status, {
    itemCount: suggestion.status === 'suggested' ? suggestion.items.length : 0,
    lastWeek,
  });
  if (!message) return 'nothing';
  await notifyShop(
    db,
    { shopId: shop.shopId, designerIds: [] },
    {
      event: WEEKLY_SUGGEST_EVENT,
      dedupeKey: weeklySuggestDedupeKey(weekStart, shop.shopId),
      ...message,
    },
  );
  return 'sent';
}

/**
 * 이번 주 권유 알림을 샵마다 한 번 보낸다. 같은 주에 다시 불러도 이미 받은 샵에는 다시 가지 않는다(dedupe_key).
 * 한 샵이 실패해도 나머지는 보낸다
 */
export async function sendWeeklySuggestions(db: Db, now: Date): Promise<WeeklySuggestSummary> {
  const weekStart = weekStartOf(now);
  const targets = await readWeeklySuggestShops(db);
  const summary: WeeklySuggestSummary = {
    shops: targets.length,
    sent: 0,
    nothingToSuggest: 0,
    failed: 0,
  };
  for (let start = 0; start < targets.length; start += SEND_CONCURRENCY) {
    const results = await Promise.allSettled(
      targets
        .slice(start, start + SEND_CONCURRENCY)
        .map((shop) => sendForShop(db, shop, weekStart, now)),
    );
    for (const result of results) {
      if (result.status === 'rejected') {
        summary.failed += 1;
        console.error('[notify] 주간 매물 권유 알림을 보내지 못했어요:', result.reason);
      } else if (result.value === 'sent') {
        summary.sent += 1;
      } else {
        summary.nothingToSuggest += 1;
      }
    }
  }
  return summary;
}
