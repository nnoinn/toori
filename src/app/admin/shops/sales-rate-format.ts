// 운영자 샵 상세 '판매율' 표(A-106)의 줄. 정의와 비율은 첫 화면 핵심 지표와 같은 함수를 쓴다.
// 샵 하나는 매물이 적어서 비율만 보면 한 개 차이가 크게 보인다. 그래서 센 수도 같이 적는다

import { formatDuration } from '@/lib/format';
import type { SalesMetrics, SlotSales } from '@/server/metrics/types';

import { percentText, salesRate, sellableSlots, WINDOW_SALES_LABEL } from '../metrics/format';

export type SalesRateCell = {
  /** 예: '25%'. 셀 것이 없으면 '-' */
  rate: string;
  /** 예: '12개 중 3개'. 셀 것이 없으면 없다 */
  count: string | null;
};

export type SalesRateRow = { label: string; cells: SalesRateCell[] };

function slotCell(slots: SlotSales): SalesRateCell {
  const sellable = sellableSlots(slots);
  return {
    rate: salesRate(slots),
    count: sellable > 0 ? `${sellable}개 중 ${slots.sold}개` : null,
  };
}

function windowCell({ openMinutes, reservedMinutes }: SalesMetrics['windows']): SalesRateCell {
  return {
    rate: percentText(reservedMinutes, openMinutes),
    count:
      openMinutes > 0
        ? `${formatDuration(openMinutes)} 중 ${formatDuration(reservedMinutes) || '0분'}`
        : null,
  };
}

/** 기간마다 센 것을 받아 줄(한 시술, 할인율별, 시간대)마다 기간 순서대로 칸을 만든다 */
export function toSalesRateRows(periods: readonly SalesMetrics[]): SalesRateRow[] {
  const rates = periods[0]?.byDiscountRate.map((row) => row.discountRate) ?? [];
  return [
    { label: '한 시술 매물', cells: periods.map((metrics) => slotCell(metrics.slots)) },
    ...rates.map((rate, index) => ({
      label: `${rate}% 할인`,
      cells: periods.map((metrics) => slotCell(metrics.byDiscountRate[index])),
    })),
    { label: WINDOW_SALES_LABEL, cells: periods.map((metrics) => windowCell(metrics.windows)) },
  ];
}
