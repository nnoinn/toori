// 조건 알림 설정(C-604, #721) 규칙과 문구. 손님이 정한 조건(요일·시간대·가격·동네·업종·할인율)에 맞는 매물이
// 게시되면 바로 알린다. 저장·고치기·지우기는 강규민님 서버 함수(@/server/notifications/alert-conditions, 연결 26 #750)가
// 하고, 이 파일은 고른 값을 짧은 글로 보여 주고 저장 전에 값을 맞추는 일만 한다(12/5 정찬형 시안 확인).
// 밤에도 받기는 야간 알림 수신 동의(동의 문구 7-1, 12/7)다

import { MIN_DISCOUNT_OPTIONS, type TimeRangeKey } from '@/features/map/filters';
import { isPriceRangeReversed, priceRangeLabel } from '@/features/map/price-range';
import { findRegion, regionFullName } from '@/features/map/regions';
import { formatHourLabel } from '@/lib/time';
import type { AlertConditionInput } from '@/server/notifications/alert-conditions';
import {
  categoryLabel,
  MARKETING_CONSENT_RECHECK_MONTHS,
  PUSH_QUIET_HOURS,
  TIME_FILTER_RANGES,
  type DiscountRate,
} from '@/server/policy';

import { formatMonthsLabel } from '@/app/(customer)/(focus)/join/agreements';

import { OPTIONAL_CONSENT_NAMES } from '../profile-rules';

/** 조건 알림 주소. 내 정보 > 알림의 '조건 알림' 줄을 누르면 열린다(#750 Q1) */
export const ALERT_CONDITIONS_PATH = '/me/alert-conditions';

/**
 * 조건 하나(고르는 중인 값 포함). 서버 함수(연결 26)가 받는 값 그대로다. 빈 목록과 null은 '상관없음'이다.
 * 요일은 0 일 ~ 6 토, 가격은 할인된 판매가의 하한·상한(원). 서버는 최저가를 안 보내면 지우므로(#932) 늘 같이 보낸다
 */
export type AlertConditionValues = Required<AlertConditionInput>;

/** 모두 '상관없음'인 조건. [조건 더하기]를 누르면 이 값에서 시작한다 */
export const EMPTY_ALERT_CONDITION: AlertConditionValues = {
  weekdays: [],
  timeRanges: [],
  minSalePrice: null,
  maxSalePrice: null,
  sigunguCode: null,
  category: null,
  minDiscountRate: null,
};

/** 요일 이름. 자리가 요일 값(0 일 ~ 6 토)이다 */
const WEEKDAY_NAMES = ['일', '월', '화', '수', '목', '금', '토'] as const;

/** 화면에 요일을 놓는 순서(월~일) */
export const WEEKDAY_DISPLAY_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;

const WORKDAYS = [1, 2, 3, 4, 5];
const WEEKEND = [6, 0];

/** 요일 값(0 일 ~ 6 토)의 이름 */
export function weekdayName(day: number): string {
  return WEEKDAY_NAMES[day] ?? '';
}

/**
 * 저장하기 전에 값을 맞춘다. 겹친 값은 하나로 줄이고 요일은 0~6, 시간대는 오전·오후·저녁 순서로 놓는다.
 * 요일 7개나 시간대 3개를 모두 고르면 '상관없음'과 같아서 비운다
 */
export function normalizeAlertCondition(values: AlertConditionValues): AlertConditionValues {
  const weekdays = WEEKDAY_NAMES.map((_, day) => day).filter((day) =>
    values.weekdays.includes(day),
  );
  const timeRanges = TIME_FILTER_RANGES.map((range) => range.key).filter((key) =>
    values.timeRanges.includes(key),
  );
  return {
    ...values,
    weekdays: weekdays.length === WEEKDAY_NAMES.length ? [] : weekdays,
    timeRanges: timeRanges.length === TIME_FILTER_RANGES.length ? [] : timeRanges,
  };
}

/** 모든 칸이 '상관없음'인지. 그러면 새 매물이 모두 와서 저장을 막는다(#750 Q2, 서버도 EMPTY_CONDITION으로 막는다) */
export function isEmptyAlertCondition(values: AlertConditionValues): boolean {
  const v = normalizeAlertCondition(values);
  return (
    v.weekdays.length === 0 &&
    v.timeRanges.length === 0 &&
    v.minSalePrice === null &&
    v.maxSalePrice === null &&
    v.sigunguCode === null &&
    v.category === null &&
    v.minDiscountRate === null
  );
}

function sameDays(picked: readonly number[], days: readonly number[]): boolean {
  return picked.length === days.length && days.every((day) => picked.includes(day));
}

/** 요일 요약. 월~금이면 '평일', 토·일이면 '주말', 그 밖에는 '월·수·금'처럼 월~일 순서로. 고르지 않았으면 null */
export function weekdaySummary(days: readonly number[]): string | null {
  const picked = WEEKDAY_DISPLAY_ORDER.filter((day) => days.includes(day));
  if (picked.length === 0) return null;
  if (sameDays(picked, WORKDAYS)) return '평일';
  if (sameDays(picked, WEEKEND)) return '주말';
  return picked.map(weekdayName).join('·');
}

/** 시간대 요약. 예: '오전·저녁'. 고르지 않았으면 null */
function timeRangeSummary(keys: readonly TimeRangeKey[]): string | null {
  const labels = TIME_FILTER_RANGES.filter((range) => keys.includes(range.key)).map(
    (range) => range.label,
  );
  return labels.length > 0 ? labels.join('·') : null;
}

/** 동네 꼬리표. 동네 목록에 없으면 코드 그대로(관심 동네와 같다) */
function regionLabel(code: string): string {
  const region = findRegion(code);
  return region ? regionFullName(region) : code;
}

/** 할인율 꼬리표. 예: '할인 30% 이상', 가장 큰 값은 '할인 50%'(필터의 할인율 이름표를 쓴다) */
function discountLabel(rate: DiscountRate): string {
  const option = MIN_DISCOUNT_OPTIONS.find((item) => item.rate === rate);
  return `할인 ${option?.label ?? `${rate}% 이상`}`;
}

/**
 * 조건을 짧은 꼬리표 목록으로. 요일·시간대·가격·동네·업종·할인율 순서이고 '상관없음'인 칸은 뺀다.
 * 예: ['주말', '저녁', '2만~3만 원', '안산시 상록구', '미용실', '할인 30% 이상']. 가격은 필터와 같은 글이다.
 * 고르는 중에 최저가를 최고가보다 크게 적었으면 가격도 뺀다(다시 적으라는 말은 가격 칸 아래에 보인다)
 */
export function alertConditionTags(values: AlertConditionValues): string[] {
  const v = normalizeAlertCondition(values);
  const price = { min: v.minSalePrice, max: v.maxSalePrice };
  const tags = [
    weekdaySummary(v.weekdays),
    timeRangeSummary(v.timeRanges),
    isPriceRangeReversed(price) ? null : priceRangeLabel(price),
    v.sigunguCode === null ? null : regionLabel(v.sigunguCode),
    v.category === null ? null : categoryLabel(v.category),
    v.minDiscountRate === null ? null : discountLabel(v.minDiscountRate),
  ];
  return tags.filter((tag) => tag !== null);
}

/** 지금 열린 고르기 칸. 새 조건이거나, 고치는 조건 */
export type AlertConditionEditTarget = { kind: 'new' } | { kind: 'edit'; id: string };

/**
 * 서버에서 목록이 새로 왔을 때 열린 고르기 칸을 어떻게 할지. 고르던 것이 지워지지 않게 그대로 두고, 고치던 조건이 지워졌으면 닫는다.
 * 다른 화면에 갔다 오거나 위 메뉴의 결제 중 매물을 그만두면, 목록이 그대로여도 서버가 새로 보내 준다
 */
export function keepEditTarget(
  editing: AlertConditionEditTarget | null,
  conditions: readonly { id: string }[],
): AlertConditionEditTarget | null {
  if (editing?.kind !== 'edit') return editing;
  return conditions.some((condition) => condition.id === editing.id) ? editing : null;
}

/** 저장한 조건을 목록에 넣는다. 새 조건은 맨 뒤에 더하고, 고친 조건이나 서버의 새 목록에 이미 들어온 조건은 그 자리에서 바꾼다 */
export function withCondition<T extends { id: string }>(conditions: readonly T[], saved: T): T[] {
  return conditions.some((condition) => condition.id === saved.id)
    ? conditions.map((condition) => (condition.id === saved.id ? saved : condition))
    : [...conditions, saved];
}

/** 화면 위 설명 */
export const ALERT_CONDITIONS_INTRO =
  '요일·시간대·가격·동네를 정해 두면, 맞는 매물이 올라올 때 바로 알려 드려요(조건을 만들거나 고친 뒤에 올라온 매물부터).';

/** 관심 동네·팔로우한 샵 알림 동의(interest_alert)가 꺼져 있을 때. 이 자리에서 동의를 받는다(#750) */
export const ALERT_CONDITIONS_NEEDS_CONSENT = `조건 알림은 광고성 정보라서 '${OPTIONAL_CONSENT_NAMES.interest_alert}' 수신에 동의해야 받을 수 있어요.`;

/** 조건이 하나도 없을 때 */
export const ALERT_CONDITIONS_EMPTY_TITLE = '아직 만든 조건이 없어요';
export const ALERT_CONDITIONS_EMPTY_HELP =
  "예를 들어 '주말 · 저녁 · 3만 원 이하 · 안산시 상록구'처럼 정해 보세요.";

/** 조건을 다 만들었을 때. 개수는 서버가 준 값(maxCount)이다 */
export function alertConditionsFullText(maxCount: number): string {
  return `조건 알림은 ${maxCount}개까지 만들 수 있어요. 새로 만들려면 하나를 지워 주세요.`;
}

/** 모든 칸이 '상관없음'일 때 저장 버튼 위 안내 */
export const ALERT_CONDITION_EMPTY_NOTE =
  "조건을 하나 이상 골라 주세요. 모두 '상관없음'이면 새 매물이 모두 와요.";

/** 저장 버튼 위에서 고른 조건을 미리 보여 줄 때 앞말. 예: '이렇게 받아요 · 주말 · 저녁' */
export const ALERT_CONDITION_PREVIEW_PREFIX = '이렇게 받아요';

/** 밤에도 받기 스위치 이름(C-604). 예: '밤 9시~아침 8시에도 받기' */
export const NIGHT_ALERT_LABEL = `${formatHourLabel(PUSH_QUIET_HOURS.start)}~${formatHourLabel(PUSH_QUIET_HOURS.end)}에도 받기`;

/** 밤에도 받기 스위치가 받는 동의의 제목(동의 문구 7-1). 예: '(선택) 야간 알림 수신 동의' */
export const NIGHT_ALERT_CONSENT_TITLE = `(선택) ${OPTIONAL_CONSENT_NAMES.night_alert} 수신 동의`;

/** 야간 알림 수신 동의 문구(동의 문구 7-1, 12/7 nnoinn). 스위치 아래 [보기]로 펼친다. 시각·주기는 정책값이다 */
export const NIGHT_ALERT_CONSENT_LINES = [
  `${formatHourLabel(PUSH_QUIET_HOURS.start)}부터 ${formatHourLabel(PUSH_QUIET_HOURS.end)} 사이에도 내 조건에 맞는 매물이 올라오면 바로 푸시 알림으로 알려 드려요.`,
  '받는 정보: 내가 만든 조건 알림에 맞는 새 할인 매물 소식(광고성 정보)',
  `동의하지 않으면 그 시간에 올라온 매물은 ${formatHourLabel(PUSH_QUIET_HOURS.end)}에 한 번에 모아 알려 드려요.`,
  '조건 알림과 따로 켜고 끌 수 있어요.',
  '내 정보 > 조건 알림에서 언제든 끌 수 있어요.',
  `동의하신 날부터 ${formatMonthsLabel(MARKETING_CONSENT_RECHECK_MONTHS)}마다 동의 여부를 다시 알려 드려요.`,
];

/** 내 정보 > 알림의 조건 알림 줄 설명. 조건 수를 불러오지 못했으면(null) 개수 없이 쓴다 */
export function alertConditionsRowNote(count: number | null): string {
  if (count === null) return '맞는 매물이 올라오면 바로 알려 드려요';
  return count > 0
    ? `조건 ${count}개 · 맞는 매물이 올라오면 바로 알려 드려요`
    : '조건을 정해 두면 맞는 매물을 바로 알려 드려요';
}
