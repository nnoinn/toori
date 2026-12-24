import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { PlatformMetrics, SalesMetrics } from '@/server/metrics/types';

const mocks = vi.hoisted(() => ({
  ensureAdminPage: vi.fn(),
  getSalesMetrics: vi.fn(),
  getPlatformMetrics: vi.fn(),
}));

vi.mock('@/server/auth', () => ({ ensureAdminPage: mocks.ensureAdminPage }));
vi.mock('@/server/metrics', () => ({
  getSalesMetrics: mocks.getSalesMetrics,
  getPlatformMetrics: mocks.getPlatformMetrics,
}));
vi.mock('@/db', () => ({ getDb: () => 'db' }));
vi.mock('@/lib/request-time', () => ({
  getRequestNow: async () => new Date('2026-12-23T03:00:00Z'),
}));

import { MetricsSection } from './metrics-section';

const none = { posted: 0, sold: 0, excluded: 0 };
const SALES: SalesMetrics = {
  slots: none,
  byDiscountRate: [],
  windows: { openMinutes: 0, reservedMinutes: 0 },
  visits: { visited: 0, noShow: 0 },
  customers: { new: 0, returning: 0 },
};
const PLATFORM: PlatformMetrics = {
  sales: { reservations: 3, bookingAmount: 0, paidAmount: 0, cancelledAmount: 0 },
  holds: { total: 0, paid: 0 },
  cancellations: {
    confirmed: 0,
    byActor: { customer: 0, owner_fault: 0, system: 0, admin: 0, agreed: 0 },
    autoCancelled: 0,
  },
  ratings: { total: 0, count: 0 },
  posted: { slots: 4, windows: 1 },
  activeShops: 0,
  exposure: { slots: 0, minutes: 0 },
  reuse: { platform: { customers: 0, returned: 0 }, sameShop: { customers: 0, returned: 0 } },
  daily: [
    { date: '2026-12-22', slots: 4, windows: 1, reservations: 0 },
    { date: '2026-12-23', slots: 0, windows: 0, reservations: 3 },
  ],
};

const render = async (days?: string) =>
  renderToStaticMarkup(await MetricsSection({ searchParams: Promise.resolve({ days }) }));

describe('운영자 첫 화면의 핵심 지표', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.ensureAdminPage.mockResolvedValue({ userId: 'admin' });
    mocks.getSalesMetrics.mockResolvedValue(SALES);
    mocks.getPlatformMetrics.mockResolvedValue(PLATFORM);
  });

  it('운영자가 아니면 숫자를 세지 않고 멈춘다', async () => {
    mocks.ensureAdminPage.mockRejectedValue(new Error('NOT_FOUND'));
    await expect(render()).rejects.toThrow('NOT_FOUND');
    expect(mocks.getSalesMetrics).not.toHaveBeenCalled();
    expect(mocks.getPlatformMetrics).not.toHaveBeenCalled();
  });

  it('고른 기간으로 투리 전체를 세고, 고른 기간 버튼을 표시한다', async () => {
    const html = await render('30');
    const now = new Date('2026-12-23T03:00:00Z');
    const period = { from: new Date('2026-11-23T15:00:00Z'), to: now, now };
    expect(mocks.getSalesMetrics).toHaveBeenCalledWith('db', period);
    expect(mocks.getPlatformMetrics).toHaveBeenCalledWith('db', period);
    expect(html).toContain('11/24~12/23');
    expect(html.match(/<a [^>]*aria-current="true"[^>]*>(.*?)<\/a>/)?.[1]).toContain('30');
  });

  it('날짜별 수를 그래프와 같은 값의 표로도 보여 준다(가까운 날부터)', async () => {
    const html = await render();
    const rows = [...html.matchAll(/<tr[^>]*><th scope="row"[^>]*>(.*?)<\/th>(.*?)<\/tr>/g)];
    expect(rows.map(([, date, cells]) => [date, cells.replace(/<[^>]+>/g, ' ').trim()])).toEqual([
      ['12/23', '0개  0개  3건'],
      ['12/22', '4개  1개  0건'],
    ]);
    // 가장 많은 날의 막대: 게시 5개는 눈금 6까지 중 83%, 예약 3건은 눈금 4까지 중 75%
    expect(html).toMatch(/height:83\.3\d*%/);
    expect(html).toContain('height:75%');
  });
});
