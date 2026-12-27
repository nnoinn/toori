// 조건 알림 맞추기·보내는 때·문구 (C-604 ②, 연결 26 #750 3장). DB 없이 돈다. 읽기·보내기는 condition-alerts.ts가 한다.
// - 조건을 만들거나 고친 뒤 게시된 매물만 맞춘다(조건을 만들자마자 지난 매물 알림이 한꺼번에 가지 않게)
// - 한 시술 매물은 시작 시각이 고른 시간대 구간 안이면, 시간대 매물은 시작~끝이 그 구간과 겹치면 맞는다(12/7 사용자 결정).
//   요일은 둘 다 시작 날짜(한국 시간)로 본다
// - 시간대 매물은 서비스 하나라도 최소·최대 판매가와 최소 할인율이 맞으면 맞는다(같은 서비스가 모두 맞아야 한다)
// - 광고성 정보라 제목 앞에 (광고)와 보내는 곳, 내용 끝에 끄는 곳을 넣는다(동의 문구 6장)

import { REGION_PARAM } from '@/features/map/region-link';
import { applyFiltersToSearch, EMPTY_FILTERS } from '@/features/map/filters';
import { SITE_NAME } from '@/lib/site';
import { addHours, formatEndTime, formatKst, kstToUtc, utcToKst } from '@/lib/time';
import { PUSH_QUIET_HOURS, TIME_FILTER_RANGES } from '@/server/policy';

import { adTitle } from './ad';
import type { AlertTimeRange, ParsedAlertCondition } from './alert-condition-rules';

/** 알림에 담을 매물의 서비스 하나(한 시술 매물은 하나, 시간대는 올린 서비스마다) */
export type AlertService = { name: string; salePrice: number; discountRate: number };

/** 지금 게시중인 매물 하나 */
export type AlertItem = {
  kind: 'slot' | 'window';
  id: string;
  shopId: string;
  shopName: string;
  sigunguCode: string;
  category: string;
  startAt: Date;
  endAt: Date;
  /** 게시된 시각(바로 게시면 등록 시각, 미리 올린 매물은 게시 시각) */
  publishAt: Date;
  newCustomerOnly: boolean;
  services: AlertService[];
};

type Condition = Pick<
  ParsedAlertCondition,
  | 'weekdays'
  | 'timeRanges'
  | 'minSalePrice'
  | 'maxSalePrice'
  | 'sigunguCode'
  | 'category'
  | 'minDiscountRate'
>;

/** 맞추기에 쓰는 조건 하나 */
export type MatchCondition = Condition & { id: string; updatedAt: Date };

/** 한 손님에게 맞은 매물. 조건 여러 개에 맞으면 맞은 서비스를 합치고 맞은 조건을 모두 적는다 */
export type AlertMatch = { item: AlertItem; services: AlertService[]; conditionIds: string[] };

/**
 * 바로 보내기가 실패했거나 작업이 멈췄을 때 다시 잡는 기간(시간). 밤에도 받는 손님은 지금부터,
 * 아침 모음은 아침 8시부터 이만큼 앞까지 게시된 매물을 본다
 */
export const ALERT_LOOKBACK_HOURS = 24;

const MINUTE_MS = 60 * 1000;
const DAY_MINUTES = 24 * 60;
const OFF_PLACE = '내 정보 > 조건 알림';

function minutesOfDay(date: Date): number {
  const t = utcToKst(date);
  return t.hour * 60 + t.minute;
}

/** 시간대 구간(오전·오후·저녁)에 드는지. 한 시술은 시작 시각, 시간대는 시작~끝이 구간과 겹치면 */
export function inTimeRange(
  item: Pick<AlertItem, 'kind' | 'startAt' | 'endAt'>,
  key: AlertTimeRange,
): boolean {
  const range = TIME_FILTER_RANGES.find((r) => r.key === key);
  if (!range) return false;
  const from = (range.min ?? 0) * 60;
  const to = (range.max ?? 24) * 60;
  const start = minutesOfDay(item.startAt);
  if (item.kind === 'slot') return start >= from && start < to;
  const end = start + (item.endAt.getTime() - item.startAt.getTime()) / MINUTE_MS;
  // 자정을 넘는 시간대는 다음 날의 같은 구간과도 겹치는지 본다
  return [0, DAY_MINUTES].some((day) => start < to + day && end > from + day);
}

/** 조건에 맞는 서비스. 빈 목록이면 이 매물은 조건에 맞지 않는다 */
export function matchedServices(condition: Condition, item: AlertItem): AlertService[] {
  if (condition.sigunguCode !== null && condition.sigunguCode !== item.sigunguCode) return [];
  if (condition.category !== null && condition.category !== item.category) return [];
  if (
    condition.weekdays.length > 0 &&
    !condition.weekdays.includes(utcToKst(item.startAt).weekday)
  ) {
    return [];
  }
  if (
    condition.timeRanges.length > 0 &&
    !condition.timeRanges.some((key) => inTimeRange(item, key))
  ) {
    return [];
  }
  return item.services.filter(
    (service) =>
      (condition.minSalePrice === null || service.salePrice >= condition.minSalePrice) &&
      (condition.maxSalePrice === null || service.salePrice <= condition.maxSalePrice) &&
      (condition.minDiscountRate === null || service.discountRate >= condition.minDiscountRate),
  );
}

/** 한 손님의 조건(만든 순서)에 맞는 매물. 조건을 만들거나 고친 시각보다 먼저 게시된 매물은 맞추지 않는다 */
export function matchAlertItems(
  conditions: readonly MatchCondition[],
  items: readonly AlertItem[],
): AlertMatch[] {
  const matches: AlertMatch[] = [];
  for (const item of items) {
    const picked = new Set<AlertService>();
    const conditionIds: string[] = [];
    for (const condition of conditions) {
      if (item.publishAt.getTime() < condition.updatedAt.getTime()) continue;
      const services = matchedServices(condition, item);
      if (services.length === 0) continue;
      conditionIds.push(condition.id);
      for (const service of services) picked.add(service);
    }
    if (conditionIds.length > 0) {
      matches.push({
        item,
        services: item.services.filter((service) => picked.has(service)),
        conditionIds,
      });
    }
  }
  return matches;
}

/** 가장 최근의 아침 8시(한국 시간, 지금 포함). 이보다 먼저 게시된 매물은 밤에도 받지 않는 손님에게 아침 모음으로 간다 */
export function morningCutoff(now: Date): Date {
  const t = utcToKst(now);
  const today = kstToUtc({
    year: t.year,
    month: t.month,
    day: t.day,
    hour: PUSH_QUIET_HOURS.end,
    minute: 0,
  });
  return today.getTime() > now.getTime() ? addHours(today, -24) : today;
}

/** 이번 실행에서 읽을 매물의 게시 시각 시작(아침 모음과 밤에도 받는 손님 중 더 이른 쪽) */
export function alertItemsSince(now: Date): Date {
  return addHours(morningCutoff(now), -ALERT_LOOKBACK_HOURS);
}

/**
 * 맞은 매물을 지금 바로 보낼 것과 아침 모음에 담을 것으로 나눈다(#750 3장).
 * - 밤에도 받기를 켠 손님: 최근 ALERT_LOOKBACK_HOURS 안에 게시된 매물을 밤낮 없이 바로. 아침 모음은 없다
 * - 켜지 않은 손님: 밤(quiet)에는 보내지 않는다. 낮에는 아침 8시 뒤 게시된 매물을 바로, 그 전에 게시된 매물은 아침 모음으로
 * 신규 고객 전용·이미 보낸 매물은 DB를 봐야 해서 부른 쪽이 뺀다
 */
export function splitBySendTime(input: {
  matches: readonly AlertMatch[];
  nightAlert: boolean;
  quiet: boolean;
  now: Date;
}): { immediate: AlertMatch[]; morning: AlertMatch[] } {
  const { matches, nightAlert, quiet, now } = input;
  const publishedFrom = (match: AlertMatch, from: Date) =>
    match.item.publishAt.getTime() >= from.getTime();
  if (nightAlert) {
    const since = addHours(now, -ALERT_LOOKBACK_HOURS);
    return { immediate: matches.filter((match) => publishedFrom(match, since)), morning: [] };
  }
  if (quiet) return { immediate: [], morning: [] };
  const cutoff = morningCutoff(now);
  const since = alertItemsSince(now);
  return {
    immediate: matches.filter((match) => publishedFrom(match, cutoff)),
    morning: matches.filter(
      (match) => publishedFrom(match, since) && !publishedFrom(match, cutoff),
    ),
  };
}

/** 같은 매물은 손님마다 한 번(#750). 한 매물이 같은 손님의 조건 여러 개에 맞아도 한 번이다 */
export function conditionAlertKey(customerId: string, itemId: string): string {
  return `condition_alert:${customerId}:${itemId}`;
}

/** 밤사이 매물을 모은 아침 알림의 이벤트. 담긴 매물 id는 알림 내용의 itemIds에 남긴다(#750 12/11) */
export const MORNING_ALERT_EVENT = 'condition_alert.morning';

/** 아침 모음은 손님마다 하루 한 번. dateKey는 한국 날짜(YYYY-MM-DD) */
export function morningAlertKey(customerId: string, dateKey: string): string {
  return `${MORNING_ALERT_EVENT}:${customerId}:${dateKey}`;
}

/** 매물 하나를 바로 알리는 제목·내용·주소(#750 3장, 시간대 문구는 12/7 사용자 결정) */
export function conditionAlertText(match: AlertMatch): {
  title: string;
  body: string;
  url: string;
} {
  const { item, services } = match;
  const title = adTitle(`${SITE_NAME} · 조건에 맞는 매물이 올라왔어요`);
  const off = `알림 끄기: ${OFF_PLACE}`;
  if (item.kind === 'slot') {
    const [service] = services;
    return {
      title,
      body: `${item.shopName} · ${service.name} · ${formatKst(item.startAt)} · ${service.discountRate}% 할인. ${off}`,
      url: `/slots/${item.id}`,
    };
  }
  const names =
    services.length > 1 ? `${services[0].name} 외 ${services.length - 1}개` : services[0].name;
  const time = `${formatKst(item.startAt)}~${formatEndTime(item.startAt, item.endAt)}`;
  const best = Math.max(...services.map((service) => service.discountRate));
  return {
    title,
    body: `${item.shopName} · ${names} · ${time} · 최대 ${best}% 할인. ${off}`,
    url: `/windows/${item.id}`,
  };
}

/** 조건을 목록 필터로 연 주소. 요일과 최소·최대 판매가는 목록 필터에 없어서 넣지 않는다(#750 정찬형 답) */
export function conditionListHref(condition: Condition): string {
  const base = new URLSearchParams();
  if (condition.sigunguCode !== null) base.set(REGION_PARAM, condition.sigunguCode);
  const params = applyFiltersToSearch(base, {
    ...EMPTY_FILTERS,
    category: condition.category,
    times: [...condition.timeRanges],
    minDiscount: condition.minDiscountRate,
  });
  const query = params.toString();
  return query ? `/home/list?${query}` : '/home/list';
}

/**
 * 아침 모음 제목·내용·주소. 주소는 맞은 매물이 가장 많은 조건의 필터이고, 같으면 먼저 만든 조건이다(#750).
 * conditions는 그 손님의 조건(만든 순서)
 */
export function morningAlertText(
  matches: readonly AlertMatch[],
  conditions: readonly MatchCondition[],
): { title: string; body: string; url: string } {
  let top: MatchCondition | null = null;
  let topCount = 0;
  for (const condition of conditions) {
    const count = matches.filter((match) => match.conditionIds.includes(condition.id)).length;
    if (count > topCount) {
      top = condition;
      topCount = count;
    }
  }
  const best = Math.max(
    ...matches.flatMap((match) => match.services.map((service) => service.discountRate)),
  );
  return {
    title: adTitle(`${SITE_NAME} · 밤사이 조건에 맞는 매물 ${matches.length}개가 올라왔어요`),
    body: `최대 ${best}% 할인. 알림 끄기: ${OFF_PLACE}`,
    url: top ? conditionListHref(top) : '/home/list',
  };
}
