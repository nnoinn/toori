// 조건 알림 보내기 (C-604 ②, 연결 26 #750 3장, nnoinn 12/6 답). 서버에서만 부른다.
// 원장님이 매물·시간대를 저장하면 queueConditionAlerts가 응답 뒤 바로 보내고, 5분마다 도는 작업(/api/cron/condition-alerts)이
// 미리 올린 매물이 게시될 때·바로 보내기가 놓친 것·아침 모음을 보낸다. 같은 매물은 손님마다 한 번이라(중복 방지 키) 두 번 가지 않는다.
// 하루 횟수 제한은 없다(#750 Q3). 광고성 정보라 받는 손님은 interest_alert 동의를 켠 손님이다(동의 문구 6장).
// 맞추기와 보내는 때(밤 9시~아침 8시)는 condition-alert-rules.ts에 있다.

import 'server-only';

import { after } from 'next/server';

import { getDb } from '@/db';
import { addHours, kstDateKey } from '@/lib/time';
import { getVisitedShopIds } from '@/server/customers/new-customer';

import {
  type AlertMatch,
  alertItemsSince,
  conditionAlertKey,
  conditionAlertText,
  matchAlertItems,
  MORNING_ALERT_EVENT,
  morningAlertKey,
  morningCutoff,
  morningAlertText,
  splitBySendTime,
} from './condition-alert-rules';
import {
  type AlertItemScope,
  type AlertTarget,
  readAlertItems,
  readAlertTargets,
  readMorningAlertItemIds,
} from './condition-alert-store';
import { readSentDedupeKeys } from './consent-recheck-store';
import { isQuietHour } from './digest';
import { notify } from './notify';

type Db = ReturnType<typeof getDb>;

const EVENT = 'condition_alert';
/** 동시에 처리하는 손님 수 */
const SEND_CONCURRENCY = 10;
/** 이미 보냈는지 한 번에 확인하는 중복 방지 키 수 */
const KEY_CHUNK = 1000;
/**
 * 예전 아침 모음에 담겼는지 볼 기간. 매물은 시작 48시간 전부터 게시되고 시작 전에만 다시 열리므로,
 * 다시 열린 매물이 담겼던 아침 모음은 이 안에 있다(#750 12/11)
 */
const MORNING_ITEMS_LOOKBACK_HOURS = 7 * 24;

export type ConditionAlertSummary = {
  /** 이번에 본 게시중인 매물 수 */
  items: number;
  /** 조건 알림을 받을 수 있는 손님 수. 볼 매물이 없으면 손님을 읽지 않아 0이다 */
  customers: number;
  /** 매물 하나씩 바로 보낸 알림 수 */
  sent: number;
  /** 밤사이 매물을 모아 보낸 아침 알림 수 */
  morning: number;
  /** 보내기 실패 수(손님을 통째로 못 본 경우 한 명에 1) */
  failed: number;
};

type Plan = { target: AlertTarget; immediate: AlertMatch[]; morning: AlertMatch[] };
type Counts = Pick<ConditionAlertSummary, 'sent' | 'morning' | 'failed'>;

function logFailure(error: unknown) {
  console.error('[notify] 조건 알림 실패:', error instanceof Error ? error.name : 'unknown');
}

async function readSentKeys(db: Db, keys: readonly string[]): Promise<Set<string>> {
  const sent = new Set<string>();
  for (let start = 0; start < keys.length; start += KEY_CHUNK) {
    const chunk = await readSentDedupeKeys(db, keys.slice(start, start + KEY_CHUNK));
    for (const key of chunk) sent.add(key);
  }
  return sent;
}

/**
 * 예전 아침 모음으로 이미 받은 매물의 키(conditionAlertKey). 아침 모음은 매물마다 키를 남기지 않아서,
 * 모음으로 받은 매물이 예약됐다가 다시 열려도 같은 손님에게 또 가지 않게 하나씩 보낸 키처럼 본다(#750 12/11)
 */
async function readMorningSentKeys(
  db: Db,
  plans: readonly Plan[],
  now: Date,
): Promise<Set<string>> {
  const itemIds = [
    ...new Set(
      plans.flatMap(({ immediate, morning }) =>
        [...immediate, ...morning].map((match) => match.item.id),
      ),
    ),
  ];
  const keys = new Set<string>();
  for (let start = 0; start < plans.length; start += KEY_CHUNK) {
    const chunk = plans.slice(start, start + KEY_CHUNK);
    const byUser = await readMorningAlertItemIds(db, {
      userIds: chunk.map((plan) => plan.target.userId),
      itemIds,
      since: addHours(now, -MORNING_ITEMS_LOOKBACK_HOURS),
    });
    for (const { target } of chunk) {
      for (const itemId of byUser.get(target.userId) ?? []) {
        keys.add(conditionAlertKey(target.customerId, itemId));
      }
    }
  }
  return keys;
}

/**
 * 한 손님에게 보낸다. 이미 보낸 매물과 이 손님이 볼 수 없는 신규 고객 전용 매물은 뺀다.
 * cutoff는 가장 최근 아침 8시, dateKey는 그 아침 모음의 한국 날짜다
 */
async function sendToCustomer(
  db: Db,
  plan: Plan,
  input: { sent: ReadonlySet<string>; dateKey: string; cutoff: Date },
): Promise<Counts> {
  const { target } = plan;
  const { customerId, userId } = target;
  const notSent = (match: AlertMatch) =>
    !input.sent.has(conditionAlertKey(customerId, match.item.id));
  // 아침 모음을 이미 받았으면 아침 8시 전에 게시된 매물은 모음에 담긴 것이라 하나씩 다시 보내지 않는다.
  // 아침 모음을 받은 뒤 같은 날 밤에도 받기를 켠 손님에게 같은 매물이 또 가지 않게(#784 리뷰)
  const morningSent = input.sent.has(morningAlertKey(customerId, input.dateKey));
  const notInMorning = (match: AlertMatch) =>
    !morningSent || match.item.publishAt.getTime() >= input.cutoff.getTime();
  let immediate = plan.immediate.filter(notSent).filter(notInMorning);
  let morning = morningSent ? [] : plan.morning.filter(notSent);

  // 신규 고객 전용 매물은 그 샵 이력이 없을 때만(C-306·X-104, 고객 목록과 같다)
  const newOnlyShops = [...immediate, ...morning]
    .filter((match) => match.item.newCustomerOnly)
    .map((match) => match.item.shopId);
  if (newOnlyShops.length > 0) {
    const visited = await getVisitedShopIds(customerId, newOnlyShops, db);
    const visible = (match: AlertMatch) =>
      !match.item.newCustomerOnly || !visited.has(match.item.shopId);
    immediate = immediate.filter(visible);
    morning = morning.filter(visible);
  }

  const counts: Counts = { sent: 0, morning: 0, failed: 0 };
  for (const match of immediate) {
    try {
      await notify(db, {
        userId,
        accountType: 'customer',
        event: EVENT,
        dedupeKey: conditionAlertKey(customerId, match.item.id),
        ...conditionAlertText(match),
      });
      counts.sent += 1;
    } catch (error) {
      counts.failed += 1;
      logFailure(error);
    }
  }
  if (morning.length > 0) {
    try {
      await notify(db, {
        userId,
        accountType: 'customer',
        event: MORNING_ALERT_EVENT,
        dedupeKey: morningAlertKey(customerId, input.dateKey),
        ...morningAlertText(morning, target.conditions),
        // 담긴 매물을 남겨 두면 그 매물이 다시 열려도 이 손님에게 또 가지 않는다(#750 12/11)
        itemIds: morning.map((match) => match.item.id),
      });
      counts.morning += 1;
    } catch (error) {
      counts.failed += 1;
      logFailure(error);
    }
  }
  return counts;
}

/** 지금 게시중인 매물(scope가 있으면 그 매물만)을 조건에 맞는 손님에게 보낸다. 한 손님이 실패해도 나머지는 보낸다 */
async function sendMatching(
  db: Db,
  now: Date,
  scope?: AlertItemScope,
): Promise<ConditionAlertSummary> {
  const items = await readAlertItems(db, { since: alertItemsSince(now), now, scope });
  const summary: ConditionAlertSummary = {
    items: items.length,
    customers: 0,
    sent: 0,
    morning: 0,
    failed: 0,
  };
  if (items.length === 0) return summary;

  const targets = await readAlertTargets(db);
  summary.customers = targets.length;
  const quiet = isQuietHour(now);
  // 아침 모음 날짜는 가장 최근 아침 8시의 날짜다. 밤 0시~아침 8시에는 어제 날짜라서, 어제 아침 모음에 담겼고
  // 아직 밤에도 받기의 24시간 안에 있는 매물도 거른다
  const cutoff = morningCutoff(now);
  const dateKey = kstDateKey(cutoff);
  const plans: Plan[] = targets
    .map((target) => ({
      target,
      ...splitBySendTime({
        matches: matchAlertItems(target.conditions, items),
        nightAlert: target.nightAlert,
        quiet,
        now,
      }),
    }))
    .filter((plan) => plan.immediate.length + plan.morning.length > 0);

  // 아침 모음 키는 손님마다 늘 읽는다(밤에도 받는 손님도 오늘 아침 모음을 받았는지 봐야 한다)
  const sent = await readSentKeys(
    db,
    plans.flatMap(({ target, immediate, morning }) => [
      ...[...immediate, ...morning].map((match) =>
        conditionAlertKey(target.customerId, match.item.id),
      ),
      morningAlertKey(target.customerId, dateKey),
    ]),
  );
  // 예전 아침 모음으로 받은 매물(다시 열린 매물)도 이미 보낸 것으로 본다(#750 12/11)
  for (const key of await readMorningSentKeys(db, plans, now)) sent.add(key);

  for (let start = 0; start < plans.length; start += SEND_CONCURRENCY) {
    const results = await Promise.allSettled(
      plans
        .slice(start, start + SEND_CONCURRENCY)
        .map((plan) => sendToCustomer(db, plan, { sent, dateKey, cutoff })),
    );
    for (const result of results) {
      if (result.status === 'rejected') {
        summary.failed += 1;
        logFailure(result.reason);
        continue;
      }
      summary.sent += result.value.sent;
      summary.morning += result.value.morning;
      summary.failed += result.value.failed;
    }
  }
  return summary;
}

/**
 * 5분마다 도는 작업(/api/cron/condition-alerts). 최근 게시된 매물을 맞춰서 아직 받지 않은 손님에게 보낸다.
 * 밤 9시~아침 8시에는 밤에도 받기를 켠 손님에게만 보내고, 아침 8시 뒤 첫 실행에서 나머지 손님에게 밤사이 매물을 모아 보낸다
 */
export function sendConditionAlerts(db: Db, now: Date): Promise<ConditionAlertSummary> {
  return sendMatching(db, now);
}

/**
 * 방금 저장한 한 시술 매물·시간대를 조건에 맞는 손님에게 응답 뒤(after()) 보낸다(#750 연결 26). 저장(트랜잭션)이 성공한 뒤 한 번 부른다.
 * 미리 올린(게시예정) 매물을 넘겨도 된다: 지금 게시중이 아니면 건너뛰고 게시 시각 뒤 5분 작업이 보낸다.
 * 돌려주는 값이 없고, 실패해도 저장에는 영향이 없다(5분 작업이 다시 잡는다)
 */
export function queueConditionAlerts(input: {
  slotIds?: readonly string[];
  windowIds?: readonly string[];
}): void {
  const scope: AlertItemScope = {
    slotIds: [...new Set(input.slotIds ?? [])],
    windowIds: [...new Set(input.windowIds ?? [])],
  };
  if (scope.slotIds.length === 0 && scope.windowIds.length === 0) return;
  after(async () => {
    try {
      await sendMatching(getDb(), new Date(), scope);
    } catch (error) {
      logFailure(error);
    }
  });
}
