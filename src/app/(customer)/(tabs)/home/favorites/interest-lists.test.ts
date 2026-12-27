// 관심 화면의 [매물 보기]와 [샵 보기](C-211). 마감된 매물과 팔로우한 샵은 끝까지 볼 수 있다(#1012 손-4): 20개보다 많으면 [더 보기]가 있다.
// 서버에서 그린 HTML로 본다. 눌러서 붙는 규칙은 more-items.test.ts, 진짜로 누르는 것은 E2E(interest-more.spec.ts, keep-place.spec.ts)가 본다.

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import type { ListItem } from '@/features/map/slot-list/types';

import { InterestShopsView, InterestSlotsView } from './interest-lists';

vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));
vi.mock('./actions', () => ({
  loadClosedInterests: vi.fn(),
  loadInterestShops: vi.fn(),
  reloadInterestShops: vi.fn(),
  reloadInterestSlots: vi.fn(),
}));

const SERVER_NOW = '2026-12-26T03:00:00.000Z';
const FRAME = 'bg-card';

const slot = (id: number): ListItem => ({
  kind: 'slot',
  slotId: String(id),
  shopId: String(id),
  shopName: `테스트 미용실 ${id}`,
  category: '미용실',
  menuName: `커트 ${id}번`,
  designerName: null,
  startAt: '2026-12-26T05:00:00.000Z',
  listPrice: 20000,
  salePrice: 14000,
  discountRate: 30,
  imageUrl: null,
  distanceMeters: null,
  badges: [],
});
const numbers = (count: number) => Array.from({ length: count }, (_, index) => index + 1);
const first = (total: number) => numbers(Math.min(total, 20)).map(slot);
const more = '>더 보기</button>';

describe('[매물 보기]', () => {
  const html = ({ open = 0, closed = 0 }) =>
    renderToStaticMarkup(
      createElement(InterestSlotsView, {
        source: {
          open: numbers(open).map(slot),
          closedKeys: numbers(closed).map((id) => `slot:${id}`),
          closed: first(closed),
          serverNow: SERVER_NOW,
        },
        frameClassName: FRAME,
      }),
    );

  it("'마감된 매물' 칸의 제목에는 전체 수를 적고, 20개보다 많으면 [더 보기]가 있다", () => {
    expect(html({ closed: 55 })).toContain('마감된 매물 55개');
    expect(html({ closed: 55 })).toContain('커트 20번');
    expect(html({ closed: 55 })).toContain(more);
  });

  it('마감된 매물이 20개까지면 다 보이고 [더 보기]가 없다', () => {
    expect(html({ closed: 20 })).toContain('마감된 매물 20개');
    expect(html({ closed: 20 })).not.toContain('더 보기');
  });

  it('지금 예약할 수 있는 것이 없으면 그렇게 알리고, 관심 매물이 하나도 없으면 매물 목록으로 가는 버튼을 준다', () => {
    const noneOpen = '지금 예약할 수 있는 관심 매물이 없어요.';
    expect(html({ open: 1, closed: 1 })).not.toContain(noneOpen);
    expect(html({ open: 1 })).not.toContain('마감된 매물');
    expect(html({ closed: 1 })).toContain(noneOpen);
    expect(html({})).toContain('아직 관심 매물이 없어요');
    expect(html({})).toContain('href="/home/list"');
  });
});

describe('[샵 보기]', () => {
  /** 팔로우한 샵 shopCount곳 가운데 앞의 withSlots곳에 지금 매물이 있다 */
  const html = (withSlots: number, shopCount = withSlots) =>
    renderToStaticMarkup(
      createElement(InterestShopsView, {
        source: {
          shopCount,
          order: numbers(withSlots).map(String),
          first: first(withSlots).map((item) => ({
            shop: {
              shopId: item.shopId,
              shopName: item.shopName,
              category: item.category,
              imageUrl: null,
              distanceMeters: null,
            },
            items: [item],
          })),
          serverNow: SERVER_NOW,
        },
        frameClassName: FRAME,
      }),
    );

  it('20곳보다 많으면 [더 보기]가 있고, 20곳까지면 없다', () => {
    expect(html(21)).toContain('테스트 미용실 20');
    expect(html(21)).toContain(more);
    expect(html(20)).toContain('테스트 미용실 20');
    expect(html(20)).not.toContain('더 보기');
  });

  it('팔로우한 샵 수와 그 가운데 지금 매물이 있는 샵 수를 알린다. 매물이 하나도 없거나 팔로우한 샵이 없으면 그렇게 알린다', () => {
    expect(html(2, 5)).toContain('팔로우한 샵 5곳 중 지금 예약할 수 있는 매물이 있는 2곳이에요');
    expect(html(0, 5)).toContain('팔로우한 샵에 지금 올라온 매물이 없어요');
    expect(html(0)).toContain('아직 팔로우한 샵이 없어요');
    expect(html(0)).toContain('href="/home/list"');
  });
});
