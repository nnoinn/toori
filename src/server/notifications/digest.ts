// 관심 동네·팔로우한 샵 새 매물 알림 보내기 (C-601·C-209, W17 ②, #270). 예약 작업(/api/cron/slot-digest)이 매일 오후 1시에 부른다.
// 받는 고객 수에 제한이 없다(NOTI-28, #1023 서-18). 고객을 묶어서 읽고 알림함에 넣으면, 푸시는 drainPushQueue가 차례로 보낸다.
// 시간이 다 되면 남은 고객 수를 적고 멈추고, 5분마다 도는 리마인드 작업이 같은 날 안에 이어서 한다(catch-up.ts).
// 보내기가 끝나면 알림함 기간(최근 90일)이 지난 알림을 지운다(#371).
// 광고성 정보라 제목 앞에 (광고)와 보내는 곳, 내용에 수신 거부 방법을 넣고, 밤 9시~아침 8시에는 보내지 않는다(동의 문구 6장).
// 받는 고객은 '관심 동네·팔로우한 샵 새 매물 알림' 동의(interest_alert)만 본다. 이벤트·혜택 동의(marketing)와 상관없다(11/8).

import 'server-only';

import { interestTabHref } from '@/app/(customer)/(tabs)/home/favorites/interest-tabs';
import type { getDb } from '@/db';
import { regionListHref } from '@/features/map/region-link';
import { findRegion } from '@/features/map/regions';
import { SITE_NAME } from '@/lib/site';
import { addHours, kstDateKey, utcToKst } from '@/lib/time';
import { getVisitedShopIdsOf } from '@/server/customers/new-customer';
import { NOTIFICATION_SAVE_CHUNK, PUSH_QUIET_HOURS } from '@/server/policy/notifications';

import { adTitle } from './ad';
import {
  countDigestCustomers,
  type DigestCustomer,
  digestDedupeKey,
  type DigestInterests,
  type DigestShopSlots,
  readDigestCustomers,
  readDigestInterests,
  readDigestShopSlots,
} from './digest-store';
import { deleteExpiredNotifications, inboxStart } from './inbox-store';
import { type QueueItem, queueNotifications } from './push-queue-store';

type Db = ReturnType<typeof getDb>;

const EVENT = 'slot.digest';
/** 하루 한 번 보내므로 지난 알림 뒤(24시간 안)에 게시된 매물을 담는다 */
const DIGEST_WINDOW_HOURS = 24;

export type DigestSummary = {
  /** 관심 동네나 팔로우한 샵에 새 매물이 있는 고객 수 */
  customers: number;
  /** 알림함에 넣은 고객 수. 푸시는 차례로 보낸다(PushQueueSummary) */
  sent: number;
  failed: number;
  /** 시간이 다 돼서 다음 차례로 넘긴 고객 수. 0이 아니면 5분마다 도는 리마인드 작업이 이어서 한다 */
  left: number;
  /** 밤 시간이라 보내지 않았으면 'quiet_hours' */
  skipped: 'quiet_hours' | null;
  /** 알림함 기간(최근 NOTIFICATION_INBOX_DAYS일)이 지나서 지운 알림 수(#371). 하루 한 번 도는 이 작업이 맡는다 */
  expired: number;
};

/** 광고성 알림을 보내지 않는 시간(밤 9시~아침 8시, 한국 시간)인지 */
export function isQuietHour(now: Date): boolean {
  const { hour } = utcToKst(now);
  const { start, end } = PUSH_QUIET_HOURS;
  return start > end ? hour >= start || hour < end : hour >= start && hour < end;
}

/** 한 고객에게 알릴 매물을 샵마다 센 것. 같은 매물은 관심 동네와 팔로우한 샵에 다 걸려도 한 번만 센다 */
export type DigestPick = DigestShopSlots & {
  /** 고객의 관심 동네 매물인지 */
  inArea: boolean;
  /** 고객이 팔로우한 샵 매물인지 */
  favorite: boolean;
};

/** 새 매물을 동네와 샵으로 바로 찾게 나눠 둔 것. 고객마다 모든 매물을 훑지 않는다 */
type DigestIndex = {
  byArea: Map<string, DigestShopSlots[]>;
  byShop: Map<string, DigestShopSlots[]>;
};

function indexShopSlots(shopSlots: readonly DigestShopSlots[]): DigestIndex {
  return {
    byArea: Map.groupBy(shopSlots, (item) => item.sigunguCode),
    byShop: Map.groupBy(shopSlots, (item) => item.shopId),
  };
}

function pickShopSlots(index: DigestIndex, interests: DigestInterests): DigestPick[] {
  const { areaCodes, favoriteShopIds } = interests;
  const picked = new Set([
    ...[...areaCodes].flatMap((code) => index.byArea.get(code) ?? []),
    ...[...favoriteShopIds].flatMap((shopId) => index.byShop.get(shopId) ?? []),
  ]);
  return [...picked].map((item) => ({
    ...item,
    inArea: areaCodes.has(item.sigunguCode),
    favorite: favoriteShopIds.has(item.shopId),
  }));
}

/**
 * 알림 문구와 열 주소. 매물이 없으면 null.
 * 팔로우한 샵 매물이 있으면 관심 화면 [샵 보기] 탭(#270, 관심 화면 기본 탭이 [매물 보기]로 바뀌어서 탭을 고른다, #15 12/1),
 * 관심 동네 매물만 있으면 매물이 가장 많은 동네 목록으로 간다
 */
export function digestMessage(
  picks: readonly DigestPick[],
): { title: string; body: string; url: string } | null {
  if (picks.length === 0) return null;
  const counts = new Map<string, { code: string; name: string; count: number }>();
  for (const pick of picks) {
    if (!pick.inArea) continue;
    const entry = counts.get(pick.sigunguCode) ?? {
      code: pick.sigunguCode,
      name: findRegion(pick.sigunguCode)?.name ?? pick.sigungu,
      count: 0,
    };
    entry.count += pick.count;
    counts.set(pick.sigunguCode, entry);
  }
  const regions = [...counts.values()].sort(
    (a, b) => b.count - a.count || a.code.localeCompare(b.code),
  );
  const hasFavorite = picks.some((pick) => pick.favorite);

  const places: string[] = [];
  if (hasFavorite) places.push('팔로우한 샵');
  if (regions.length > 0) {
    places.push(
      regions.length > 1 ? `${regions[0].name} 외 ${regions.length - 1}곳` : regions[0].name,
    );
  }
  const maxDiscount = Math.max(...picks.map((pick) => pick.maxDiscount));
  const total = picks.reduce((sum, pick) => sum + pick.count, 0);
  return {
    title: adTitle(`${SITE_NAME} · ${places.join('과 ')}에 새 매물 ${total}개가 올라왔어요`),
    body: `최대 ${maxDiscount}% 할인. 알림 끄기: 내 정보 > 알림 설정`,
    url: hasFavorite
      ? interestTabHref('shops')
      : regions.length > 0
        ? regionListHref(regions[0].code)
        : '/home',
  };
}

/** 고객마다 보이는 새 매물을 모아 알림으로 만든다. 신규 고객 전용 매물은 그 샵에 이력이 있는 고객에게 빼고, 남는 매물이 없으면 알림도 없다 */
async function digestItems(
  db: Db,
  input: {
    customers: readonly DigestCustomer[];
    index: DigestIndex;
    shopIds: readonly string[];
    dateKey: string;
  },
): Promise<QueueItem[]> {
  const { customers, index, shopIds, dateKey } = input;
  const customerIds = customers.map((customer) => customer.customerId);
  const interests = await readDigestInterests(db, { customerIds, shopIds });
  const candidates = customers.flatMap((customer) => {
    const interest = interests.get(customer.customerId);
    return interest ? [{ ...customer, picks: pickShopSlots(index, interest) }] : [];
  });
  const visited = await getVisitedShopIdsOf(
    customerIds,
    candidates.flatMap(({ picks }) =>
      picks.flatMap((pick) => (pick.newCustomerOnly ? [pick.shopId] : [])),
    ),
    db,
  );
  return candidates.flatMap(({ customerId, userId, picks }) => {
    const visitedShops = visited.get(customerId);
    const message = digestMessage(
      picks.filter((pick) => !(pick.newCustomerOnly && visitedShops?.has(pick.shopId))),
    );
    return message ? [{ userId, dedupeKey: digestDedupeKey(customerId, dateKey), ...message }] : [];
  });
}

/**
 * 관심 동네나 팔로우한 샵에 새 매물이 있는 고객 모두의 알림함에 알림을 하나씩 넣는다. 푸시는 drainPushQueue가 보낸다.
 * 같은 날 다시 불러도 이미 받은 고객에게는 넣지 않는다. NOTIFICATION_SAVE_CHUNK명씩 하고, 한 묶음이 실패하면 한 번 더 해 본 뒤 다음 묶음으로 간다.
 * dueAt은 이 알림을 보냈어야 할 시각이고, 그 24시간 전부터 지금까지 게시된 매물을 모은다. 전체 점검(A-117)으로 쉬었거나 앞 차례가 남긴 것을 이어서 하면 지금보다 앞이다.
 * hasTime이 false가 되면 멈추고 남은 고객 수를 left에 적는다
 */
export async function sendSlotDigest(
  db: Db,
  now: Date,
  { dueAt = now, hasTime = () => true }: { dueAt?: Date; hasTime?: () => boolean } = {},
): Promise<DigestSummary> {
  const summary: DigestSummary = {
    customers: 0,
    sent: 0,
    failed: 0,
    left: 0,
    skipped: null,
    expired: 0,
  };
  if (isQuietHour(now)) {
    summary.skipped = 'quiet_hours';
  } else {
    const since = addHours(dueAt, -DIGEST_WINDOW_HOURS);
    const shopSlots = await readDigestShopSlots(db, { since, now });
    if (shopSlots.length > 0) await saveDigests(db, { shopSlots, now, hasTime, summary });
  }
  // 알림함 기간이 지난 알림을 지운다(#371, 개인정보를 오래 두지 않게). 알림을 넣은 뒤라 지우다 실패해도 알림은 이미 있다
  summary.expired = await deleteExpiredNotifications(db, inboxStart(now));
  return summary;
}

/** 새 매물이 있는 고객을 묶음마다 읽어 알림함에 넣고 summary에 센다 */
async function saveDigests(
  db: Db,
  input: {
    shopSlots: readonly DigestShopSlots[];
    now: Date;
    hasTime: () => boolean;
    summary: DigestSummary;
  },
): Promise<void> {
  const { shopSlots, now, hasTime, summary } = input;
  const index = indexShopSlots(shopSlots);
  const shopIds = [...index.byShop.keys()];
  const dateKey = kstDateKey(now);
  let after: string | null = null;
  let retrying = false;
  while (true) {
    const target = { dateKey, sigunguCodes: [...index.byArea.keys()], shopIds, after };
    if (!hasTime()) {
      summary.left = await countDigestCustomers(db, target);
      return;
    }
    const customers = await readDigestCustomers(db, { ...target, limit: NOTIFICATION_SAVE_CHUNK });
    if (customers.length === 0) return;
    try {
      const items = await digestItems(db, { customers, index, shopIds, dateKey });
      const { saved } = await queueNotifications(db, {
        accountType: 'customer',
        event: EVENT,
        ad: true,
        items,
      });
      summary.sent += saved;
    } catch (error) {
      console.error(
        '[notify] 새 매물 알림 실패:',
        customers.length,
        error instanceof Error ? error.name : 'unknown',
      );
      // 그사이 계정이 지워진 고객이 섞이면 묶음 모두가 실패한다. 고객부터 다시 읽어 한 번 더 한다
      if (!retrying) {
        retrying = true;
        continue;
      }
      summary.failed += customers.length;
    }
    retrying = false;
    summary.customers += customers.length;
    after = customers[customers.length - 1].customerId;
  }
}
