import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { SalesMetrics } from '@/server/metrics/types';

const mocks = vi.hoisted(() => ({ ensureAdminPage: vi.fn(), getSalesMetrics: vi.fn() }));

vi.mock('@/server/auth', () => ({ ensureAdminPage: mocks.ensureAdminPage }));
vi.mock('@/server/metrics', () => ({ getSalesMetrics: mocks.getSalesMetrics }));
vi.mock('@/db', () => ({ getDb: () => 'db' }));
vi.mock('@/lib/request-time', () => ({
  getRequestNow: async () => new Date('2026-12-23T03:00:00Z'),
}));

import { ShopSalesRate } from './sales-rate';

const sold = (count: number): SalesMetrics => ({
  slots: { posted: 10, sold: count, excluded: 0 },
  byDiscountRate: [],
  windows: { openMinutes: 0, reservedMinutes: 0 },
  visits: { visited: 0, noShow: 0 },
  customers: { new: 0, returning: 0 },
});

const render = async () => renderToStaticMarkup(await ShopSalesRate({ shopId: 'shop-1' }));

describe('운영자 샵 상세의 판매율', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.ensureAdminPage.mockResolvedValue({ userId: 'admin' });
    // 7일은 1개, 30일은 4개 팔렸다
    mocks.getSalesMetrics.mockImplementation(async (_db, { from }: { from: Date }) =>
      sold(from.getTime() > new Date('2026-12-01T00:00:00Z').getTime() ? 1 : 4),
    );
  });

  it('운영자가 아니면 세지 않고 멈춘다', async () => {
    mocks.ensureAdminPage.mockRejectedValue(new Error('NOT_FOUND'));
    await expect(render()).rejects.toThrow('NOT_FOUND');
    expect(mocks.getSalesMetrics).not.toHaveBeenCalled();
  });

  it('보고 있는 샵만, 첫 화면과 같은 최근 7일과 30일로 센다', async () => {
    await render();
    const to = new Date('2026-12-23T03:00:00Z');
    expect(mocks.getSalesMetrics.mock.calls).toEqual([
      ['db', { shopId: 'shop-1', from: new Date('2026-12-16T15:00:00Z'), to }],
      ['db', { shopId: 'shop-1', from: new Date('2026-11-23T15:00:00Z'), to }],
    ]);
  });

  it('기간 이름 아래에 그 기간의 판매율이 온다', async () => {
    const text = (html: string) => html.replace(/<[^>]+>/g, '').trim();
    const html = await render();
    const [, head, body] = html.match(/<thead[^>]*>(.*?)<\/thead><tbody>(.*?)<\/tbody>/) ?? [];
    expect([...head.matchAll(/<th [^>]*>(.*?)<\/th>/g)].map(([, cell]) => text(cell))).toEqual([
      '매물',
      '최근 7일 (12/17~12/23)',
      '최근 30일 (11/24~12/23)',
    ]);
    const [first] = body.split('</tr>');
    expect(
      [...first.matchAll(/<t[hd][^>]*>(.*?)<\/t[hd]>/g)].map(([, cell]) => text(cell)),
    ).toEqual(['한 시술 매물', '10% (10개 중 1개)', '40% (10개 중 4개)']);
  });
});
