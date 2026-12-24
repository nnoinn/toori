// 운영자 첫 화면 '핵심 지표'(A-106)의 기간, 비율, 카드 문구. 숫자는 src/server/metrics가 세고 여기서는 나누고 적기만 한다.
// 나눌 수가 0이면(아직 셀 것이 없으면) 0%가 아니라 '-'로 보인다

import { formatDuration, formatWon } from '@/lib/format';
import { firstParam, type SearchValue } from '@/lib/search-params';
import { kstDateKey, startOfKstDay } from '@/lib/time';
import type {
  DailyMetrics,
  PlatformMetrics,
  SalesMetrics,
  SlotSales,
} from '@/server/metrics/types';
import { REUSE_DAYS } from '@/server/policy/admin';

import { labelCancelActor } from '../reservations/format';

/** 고를 수 있는 기간(오늘을 넣은 날 수). 앞의 것이 기본 */
export const METRICS_DAYS = [7, 30] as const;
export type MetricsDays = (typeof METRICS_DAYS)[number];

/** 첫 화면에서 핵심 지표 구역의 자리. 기간을 고르면 화면이 이 구역으로 돌아온다 */
export const METRICS_ANCHOR = 'metrics';

/** 셀 것이 없을 때 */
export const NO_VALUE = '-';

const DAY_MS = 24 * 60 * 60 * 1000;

/** 주소의 days 값. 고를 수 없는 값이면 기본 기간 */
export function toMetricsDays(value: SearchValue): MetricsDays {
  const days = Number(firstParam(value));
  return METRICS_DAYS.find((option) => option === days) ?? METRICS_DAYS[0];
}

export function metricsHref(days: MetricsDays): string {
  return `/admin${days === METRICS_DAYS[0] ? '' : `?days=${days}`}#${METRICS_ANCHOR}`;
}

/** 오늘을 넣은 최근 N일: 첫날 0시(한국)부터 지금까지 */
export function metricsPeriod(days: MetricsDays, now: Date): { from: Date; to: Date; now: Date } {
  return { from: new Date(startOfKstDay(now).getTime() - (days - 1) * DAY_MS), to: now, now };
}

/** '2026-12-03' → '12/3' */
export function shortDate(date: string): string {
  const [, month, day] = date.split('-').map(Number);
  return `${month}/${day}`;
}

/** 기간 이름. 예: '12/17~12/23' */
export function periodText({ from, to }: { from: Date; to: Date }): string {
  return `${shortDate(kstDateKey(from))}~${shortDate(kstDateKey(to))}`;
}

const count = (value: number, unit: string) => `${value.toLocaleString('ko-KR')}${unit}`;

/** 비율(%). 소수 첫째 자리까지, 딱 떨어지면 정수. 나눌 수가 0이면 '-' */
export function percentText(part: number, whole: number): string {
  if (whole <= 0) return NO_VALUE;
  return `${Math.round((part / whole) * 1000) / 10}%`;
}

/** 별점 평균. 늘 소수 첫째 자리까지(4점도 '4.0점'). 별점이 없으면 '-' */
export function averageRatingText({ total, count: ratings }: PlatformMetrics['ratings']): string {
  return ratings === 0 ? NO_VALUE : `${(total / ratings).toFixed(1)}점`;
}

/** 평균 노출 시간. 1분보다 짧으면 '1분 미만', 매물이 없으면 '-' */
export function exposureText({ slots, minutes }: PlatformMetrics['exposure']): string {
  if (slots === 0) return NO_VALUE;
  return formatDuration(Math.round(minutes / slots)) || '1분 미만';
}

export type MetricCardView = {
  title: string;
  value: string;
  /** 어떻게 센 숫자인지 한 줄 */
  how: string;
  rows: { label: string; value: string }[];
};

/** 판매율에서 나눌 수: 게시한 매물 − 팔릴 기회가 없던 마감 */
export const sellableSlots = ({ posted, excluded }: SlotSales) => posted - excluded;

/** 한 시술 매물의 판매율. 샵 상세의 판매율 칸도 같이 쓴다 */
export const salesRate = (slots: SlotSales) => percentText(slots.sold, sellableSlots(slots));

/** 시간대 매물은 개수가 아니라 시간으로 센다 */
export const WINDOW_SALES_LABEL = '시간대 매물(시간 기준)';

export function toMetricCards(
  sales: SalesMetrics,
  platform: PlatformMetrics,
): { top: MetricCardView[]; bottom: MetricCardView[] } {
  const { slots, windows, visits, customers } = sales;
  const { holds, cancellations, ratings, posted, exposure, reuse } = platform;
  const { system, ...cancelled } = cancellations.byActor;
  const cancelledTotal = Object.values(cancellations.byActor).reduce((sum, n) => sum + n, 0);

  return {
    top: [
      {
        title: '거래액',
        value: formatWon(platform.sales.bookingAmount),
        how: '확정된 예약의 금액이에요. 쿠폰을 쓰기 전 금액이고, 취소·무효와 돌려준 옵션은 빼요',
        rows: [
          { label: '실제 결제액', value: formatWon(platform.sales.paidAmount) },
          { label: '취소된 예약 금액', value: formatWon(platform.sales.cancelledAmount) },
          { label: '확정된 예약', value: count(platform.sales.reservations, '건') },
        ],
      },
      {
        title: '판매율',
        value: salesRate(slots),
        how: '한 시술 매물 중 예약된 비율이에요. 직접 마감했거나 같은 시간 예약으로 마감된 매물은 빼고 세요',
        rows: [
          ...sales.byDiscountRate.map((row) => ({
            label: `${row.discountRate}% 할인`,
            value: salesRate(row),
          })),
          {
            label: WINDOW_SALES_LABEL,
            value: percentText(windows.reservedMinutes, windows.openMinutes),
          },
        ],
      },
      {
        title: '예약 전환율',
        value: percentText(holds.paid, holds.total),
        how: '[예약하기]를 누른 뒤 결제까지 마친 비율이에요',
        rows: [
          { label: '예약하기', value: count(holds.total, '번') },
          { label: '결제 완료', value: count(holds.paid, '번') },
        ],
      },
      {
        title: '노쇼율',
        value: percentText(visits.noShow, visits.visited + visits.noShow),
        how: '방문·노쇼로 처리한 예약 중 노쇼 비율이에요',
        rows: [
          { label: '방문', value: count(visits.visited, '건') },
          { label: '노쇼', value: count(visits.noShow, '건') },
        ],
      },
      {
        title: '취소율',
        value: percentText(cancelledTotal, cancellations.confirmed),
        how: '확정된 예약 중 취소된 비율이에요',
        rows: [
          ...(Object.keys(cancelled) as (keyof typeof cancelled)[]).map((actor) => ({
            label: labelCancelActor(actor),
            value: count(cancelled[actor], '건'),
          })),
          // 지금은 늘 0이라 숨기고, 생기면 사유의 합이 취소율과 맞게 보여 준다
          ...(system > 0
            ? [{ label: labelCancelActor('system'), value: count(system, '건') }]
            : []),
          {
            label: '예약 전 자동 취소(비율에서 뺌)',
            value: count(cancellations.autoCancelled, '건'),
          },
        ],
      },
      {
        title: '신규·재방문 고객',
        value: count(customers.new + customers.returning, '명'),
        how: '샵마다 센 사람 수를 더했어요. 두 샵에 간 고객은 두 번 세요',
        rows: [
          { label: '신규', value: count(customers.new, '명') },
          { label: '재방문', value: count(customers.returning, '명') },
        ],
      },
      {
        title: '만족도 평균',
        value: averageRatingText(ratings),
        how: '고객이 남긴 별점의 평균이에요. 노쇼와 무효 예약은 빼요',
        rows: [{ label: '별점', value: count(ratings.count, '개') }],
      },
    ],
    bottom: [
      {
        title: '게시 매물',
        value: count(posted.slots + posted.windows, '개'),
        how: '이 기간에 게시된 매물이에요. 게시 전에 마감한 매물은 빼요',
        rows: [
          { label: '한 시술', value: count(posted.slots, '개') },
          { label: '시간대', value: count(posted.windows, '개') },
        ],
      },
      {
        title: '활성 샵',
        value: count(platform.activeShops, '곳'),
        how: '이 기간에 매물을 하나라도 게시한 샵이에요',
        rows: [],
      },
      {
        title: '평균 노출 시간',
        value: exposureText(exposure),
        how: '한 시술 매물이 게시된 뒤 예약되거나 마감될 때까지 걸린 시간이에요',
        rows: [{ label: '센 매물', value: count(exposure.slots, '개') }],
      },
      {
        title: `${REUSE_DAYS}일 재이용률`,
        value: percentText(reuse.platform.returned, reuse.platform.customers),
        how: `첫 예약 뒤 ${REUSE_DAYS}일 안에 다시 예약한 고객 비율이에요. ${REUSE_DAYS}일이 다 지난 고객만 세요`,
        rows: [
          {
            label: '같은 샵 재방문',
            value: percentText(reuse.sameShop.returned, reuse.sameShop.customers),
          },
          { label: '센 고객', value: count(reuse.platform.customers, '명') },
        ],
      },
    ],
  };
}

/** 그래프 세로축의 맨 위. 가운데 눈금도 정수가 되게 2·4·6·10·20·40·60·100… 중 가장 큰 값 이상인 첫 수 */
export function chartTop(max: number): number {
  for (let unit = 1; ; unit *= 10) {
    const top = [2, 4, 6, 10].map((step) => step * unit).find((step) => step >= max);
    if (top !== undefined) return top;
  }
}

/** 가로축에 날짜를 적을 자리인지. 마지막 날(오늘)부터 거꾸로 일정하게 띄워 글자가 겹치지 않게 한다 */
export function showsDateLabel(index: number, days: number): boolean {
  const step = days <= 10 ? 1 : Math.ceil(days / 6);
  return (days - 1 - index) % step === 0;
}

/** 하루에 게시한 매물(한 시술 + 시간대) */
export const postedOn = (day: DailyMetrics) => day.slots + day.windows;
