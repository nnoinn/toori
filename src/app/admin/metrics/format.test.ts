import { describe, expect, it } from 'vitest';

import type { PlatformMetrics, SalesMetrics } from '@/server/metrics/types';

import {
  averageRatingText,
  chartTop,
  exposureText,
  metricsHref,
  metricsPeriod,
  percentText,
  periodText,
  showsDateLabel,
  toMetricCards,
  toMetricsDays,
} from './format';

describe('핵심 지표 기간', () => {
  it('7일과 30일만 고를 수 있고, 없거나 다른 값이면 7일이다', () => {
    expect(toMetricsDays('7')).toBe(7);
    expect(toMetricsDays('30')).toBe(30);
    expect([undefined, '', '0', '90', '-7', 'abc'].map((value) => toMetricsDays(value))).toEqual([
      7, 7, 7, 7, 7, 7,
    ]);
  });

  it('기본 기간은 주소에 적지 않고, 고르면 핵심 지표 자리로 돌아온다', () => {
    expect(metricsHref(7)).toBe('/admin#metrics');
    expect(metricsHref(30)).toBe('/admin?days=30#metrics');
  });

  it('오늘을 넣은 최근 7일은 엿새 전 한국 0시부터 지금까지다', () => {
    // 한국 12/23 00:30 (UTC로는 아직 12/22)
    const now = new Date('2026-12-22T15:30:00Z');
    const period = metricsPeriod(7, now);
    expect(period).toEqual({ from: new Date('2026-12-16T15:00:00Z'), to: now, now });
    expect(periodText(period)).toBe('12/17~12/23');
    expect(metricsPeriod(30, now).from).toEqual(new Date('2026-11-23T15:00:00Z'));
  });
});

describe('핵심 지표 숫자 표시', () => {
  it('비율은 소수 첫째 자리까지이고, 나눌 수가 0이면 0%가 아니라 -다', () => {
    expect(percentText(1, 3)).toBe('33.3%');
    expect(percentText(2, 3)).toBe('66.7%');
    expect(percentText(1, 2)).toBe('50%');
    expect(percentText(0, 5)).toBe('0%');
    expect(percentText(0, 0)).toBe('-');
  });

  it('별점 평균은 늘 소수 첫째 자리까지다', () => {
    expect(averageRatingText({ total: 9, count: 2 })).toBe('4.5점');
    expect(averageRatingText({ total: 8, count: 2 })).toBe('4.0점');
    expect(averageRatingText({ total: 0, count: 0 })).toBe('-');
  });

  it('평균 노출 시간은 분을 매물 수로 나눠 시간으로 적는다', () => {
    expect(exposureText({ slots: 4, minutes: 310 })).toBe('1시간 18분');
    expect(exposureText({ slots: 3, minutes: 1 })).toBe('1분 미만');
    expect(exposureText({ slots: 0, minutes: 0 })).toBe('-');
  });
});

const SALES: SalesMetrics = {
  slots: { posted: 12, sold: 4, excluded: 2 },
  byDiscountRate: [
    { discountRate: 10, posted: 0, sold: 0, excluded: 0 },
    { discountRate: 20, posted: 2, sold: 0, excluded: 1 },
    { discountRate: 30, posted: 5, sold: 3, excluded: 1 },
    { discountRate: 40, posted: 0, sold: 0, excluded: 0 },
    { discountRate: 50, posted: 5, sold: 1, excluded: 0 },
  ],
  windows: { openMinutes: 600, reservedMinutes: 90 },
  visits: { visited: 9, noShow: 1 },
  customers: { new: 1200, returning: 34 },
};

const PLATFORM: PlatformMetrics = {
  sales: { reservations: 3, bookingAmount: 47000, paidAmount: 44000, cancelledAmount: 14000 },
  holds: { total: 8, paid: 3 },
  cancellations: {
    confirmed: 20,
    byActor: { customer: 2, owner_fault: 1, system: 0, admin: 1, agreed: 1 },
    autoCancelled: 6,
  },
  ratings: { total: 9, count: 2 },
  posted: { slots: 11, windows: 2 },
  activeShops: 5,
  exposure: { slots: 4, minutes: 310 },
  reuse: {
    platform: { customers: 5, returned: 3 },
    sameShop: { customers: 5, returned: 2 },
  },
  daily: [],
};

const cardsOf = (sales: SalesMetrics, platform: PlatformMetrics) => {
  const { top, bottom } = toMetricCards(sales, platform);
  return Object.fromEntries(
    [...top, ...bottom].map(({ title, value, rows }) => [
      title,
      [value, ...rows.map((row) => `${row.label} ${row.value}`)],
    ]),
  );
};

describe('핵심 지표 카드', () => {
  it('센 수를 정의대로 나눠 카드마다 보여 준다', () => {
    expect(cardsOf(SALES, PLATFORM)).toEqual({
      거래액: ['47,000원', '실제 결제액 44,000원', '취소된 예약 금액 14,000원', '확정된 예약 3건'],
      // 4 ÷ (12 − 2)
      판매율: [
        '40%',
        '10% 할인 -',
        '20% 할인 0%',
        '30% 할인 75%',
        '40% 할인 -',
        '50% 할인 20%',
        '시간대 매물(시간 기준) 15%',
      ],
      '예약 전환율': ['37.5%', '예약하기 8번', '결제 완료 3번'],
      노쇼율: ['10%', '방문 9건', '노쇼 1건'],
      // (2 + 1 + 1 + 1) ÷ 20. 예약 전 자동 취소 6건은 넣지 않는다
      취소율: [
        '25%',
        '고객 2건',
        '원장님 귀책 1건',
        '운영자 1건',
        '합의 후 취소 1건',
        '예약 전 자동 취소(비율에서 뺌) 6건',
      ],
      '신규·재방문 고객': ['1,234명', '신규 1,200명', '재방문 34명'],
      '만족도 평균': ['4.5점', '별점 2개'],
      '게시 매물': ['13개', '한 시술 11개', '시간대 2개'],
      '활성 샵': ['5곳'],
      '평균 노출 시간': ['1시간 18분', '센 매물 4개'],
      '60일 재이용률': ['60%', '같은 샵 재방문 40%', '센 고객 5명'],
    });
  });

  it('비율에 들어간 자동 취소가 있으면 사유에도 보여서 합이 맞는다', () => {
    const { byActor } = PLATFORM.cancellations;
    const cancellations = { ...PLATFORM.cancellations, byActor: { ...byActor, system: 5 } };
    const cards = cardsOf(SALES, { ...PLATFORM, cancellations });
    expect(cards['취소율'][0]).toBe('50%');
    expect(cards['취소율']).toContain('자동 5건');
  });
});

describe('날짜별 그래프의 눈금', () => {
  it('세로축 맨 위는 가장 큰 값 이상이고 반으로 나눠도 정수다', () => {
    expect([0, 1, 2, 3, 5, 7, 10, 11, 25, 61, 100, 101].map(chartTop)).toEqual([
      2, 2, 2, 4, 6, 10, 10, 20, 40, 100, 100, 200,
    ]);
  });

  it('7일은 날짜를 모두 적고, 30일은 오늘부터 닷새마다 적는다', () => {
    const shown = (days: number) =>
      Array.from({ length: days }, (_, index) => index).filter((i) => showsDateLabel(i, days));
    expect(shown(7)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(shown(30)).toEqual([4, 9, 14, 19, 24, 29]);
  });
});
