import { describe, expect, it } from 'vitest';

import type { SalesMetrics } from '@/server/metrics/types';

import { toSalesRateRows } from './sales-rate-format';

const none = { posted: 0, sold: 0, excluded: 0 };
const EMPTY: SalesMetrics = {
  slots: none,
  byDiscountRate: [
    { discountRate: 10, ...none },
    { discountRate: 50, ...none },
  ],
  windows: { openMinutes: 0, reservedMinutes: 0 },
  visits: { visited: 0, noShow: 0 },
  customers: { new: 0, returning: 0 },
};

describe('샵 상세의 판매율 표', () => {
  it('기간마다 한 시술·할인율별·시간대의 비율과 센 수를 같은 순서로 적는다', () => {
    const month: SalesMetrics = {
      ...EMPTY,
      // 14개 중 2개는 팔릴 기회가 없어서 뺀다: 3 ÷ 12
      slots: { posted: 14, sold: 3, excluded: 2 },
      byDiscountRate: [
        { discountRate: 10, posted: 9, sold: 1, excluded: 1 },
        { discountRate: 50, posted: 5, sold: 2, excluded: 1 },
      ],
      // 10시간 중 1시간 30분
      windows: { openMinutes: 600, reservedMinutes: 90 },
    };
    const nothing = { rate: '-', count: null };
    expect(toSalesRateRows([EMPTY, month])).toEqual([
      { label: '한 시술 매물', cells: [nothing, { rate: '25%', count: '12개 중 3개' }] },
      { label: '10% 할인', cells: [nothing, { rate: '12.5%', count: '8개 중 1개' }] },
      { label: '50% 할인', cells: [nothing, { rate: '50%', count: '4개 중 2개' }] },
      {
        label: '시간대 매물(시간 기준)',
        cells: [nothing, { rate: '15%', count: '10시간 중 1시간 30분' }],
      },
    ]);
  });

  it('올린 매물이 하나도 안 팔렸으면 -가 아니라 0%이고, 모두 빠졌으면 -다', () => {
    const [slots, , , windows] = toSalesRateRows([
      {
        ...EMPTY,
        slots: { posted: 5, sold: 0, excluded: 0 },
        windows: { openMinutes: 45, reservedMinutes: 0 },
      },
      { ...EMPTY, slots: { posted: 2, sold: 0, excluded: 2 } },
    ]);
    expect(slots.cells).toEqual([
      { rate: '0%', count: '5개 중 0개' },
      { rate: '-', count: null },
    ]);
    expect(windows.cells[0]).toEqual({ rate: '0%', count: '45분 중 0분' });
  });
});
