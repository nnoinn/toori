// 원장님 통계의 노쇼·손님 카드(S-504, #641). 세는 규칙은 같이 쓰는 함수(getSalesMetrics)의 DB 테스트가 보고,
// 여기서는 그 샵·그 기간으로만 부르는지, 못 읽어도 통계 화면이 멈추지 않는지, 판매율을 보여 주지 않는지 본다

import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { SalesMetrics } from '@/server/metrics/types';

const mocks = vi.hoisted(() => ({ getSalesMetrics: vi.fn() }));

vi.mock('@/server/metrics', () => ({ getSalesMetrics: mocks.getSalesMetrics }));
vi.mock('@/db', () => ({ getDb: () => 'db' }));

import { StartedCard } from './started-card';
import { readStartedStats } from './started-stats';

const NOW = new Date('2026-12-31T10:00:00+09:00');
const METRICS: SalesMetrics = {
  slots: { posted: 77, sold: 66, excluded: 0 },
  byDiscountRate: [],
  windows: { openMinutes: 600, reservedMinutes: 540 },
  visits: { visited: 27, noShow: 3 },
  customers: { new: 1200, returning: 8 },
};

beforeEach(() => {
  mocks.getSalesMetrics.mockResolvedValue(METRICS);
});
afterEach(() => {
  vi.restoreAllMocks();
  mocks.getSalesMetrics.mockReset();
});

describe('노쇼·손님 수 읽기', () => {
  it('보는 샵의 보는 달만 센다. 이번 달은 지금까지다', async () => {
    await readStartedStats('shop-1', '2026-11', NOW);
    await readStartedStats('shop-1', '2026-12', NOW);
    expect(mocks.getSalesMetrics.mock.calls).toEqual([
      [
        'db',
        {
          shopId: 'shop-1',
          from: new Date('2026-11-01T00:00:00+09:00'),
          to: new Date('2026-12-01T00:00:00+09:00'),
        },
      ],
      ['db', { shopId: 'shop-1', from: new Date('2026-12-01T00:00:00+09:00'), to: NOW }],
    ]);
  });

  it('노쇼와 손님 수만 넘기고 판매율은 화면으로 보내지 않는다(운영자만 본다)', async () => {
    expect(await readStartedStats('shop-1', '2026-12', NOW)).toEqual({
      visits: { visited: 27, noShow: 3 },
      customers: { new: 1200, returning: 8 },
    });
  });

  it('읽다가 실패하면 null이라 살린 시간과 달력은 그대로 보인다', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.getSalesMetrics.mockRejectedValue(new Error('connection lost'));
    expect(await readStartedStats('shop-1', '2026-12', NOW)).toBeNull();
    expect(log).toHaveBeenCalledOnce();
  });
});

describe('노쇼·손님 카드', () => {
  /** 칸마다 [이름, 숫자, 작은 글씨] */
  const cells = (html: string) =>
    [...html.matchAll(/<div[^>]*><dt[^>]*>.*?<\/div>/g)].map(([cell]) =>
      [...cell.matchAll(/<d[td][^>]*>(.*?)<\/d[td]>/g)].map(([, text]) =>
        text.replace(/<[^>]+>/g, ''),
      ),
    );

  it('노쇼 수와 노쇼율, 신규·재방문 손님 수를 보여 준다', () => {
    expect(cells(renderToStaticMarkup(StartedCard({ stats: METRICS })))).toEqual([
      ['노쇼', '3건', '처리한 예약 30건 중 10%'],
      ['손님', '신규 1,200명 · 재방문 8명', '이 달 전에 이용한 적이 있으면 재방문이에요'],
    ]);
  });

  it('못 읽으면 숫자 대신 "-"와 불러오지 못했다는 안내를 보여 준다', () => {
    expect(cells(renderToStaticMarkup(StartedCard({ stats: null })))).toEqual([
      ['노쇼', '-', '불러오지 못했어요'],
      ['손님', '-', '불러오지 못했어요'],
    ]);
  });
});
