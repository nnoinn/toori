// 관심 화면의 두 목록(마감된 매물, 팔로우한 샵)은 끝까지 볼 수 있다(C-211, #1012 손-4): 20개보다 많으면 [더 보기]가 있다.
// 서버에서 그린 HTML로 본다. 눌러서 붙는 규칙은 more-items.test.ts, 진짜로 누르는 것은 E2E(interest-more.spec.ts)가 본다.

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import type { ListItem } from '@/features/map/slot-list/types';

import { ClosedInterestList, InterestShopList } from './interest-lists';

vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));
vi.mock('./actions', () => ({ loadClosedInterests: vi.fn(), loadInterestShops: vi.fn() }));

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

describe('마감된 매물 칸', () => {
  const html = (total: number) =>
    renderToStaticMarkup(
      createElement(ClosedInterestList, {
        order: numbers(total).map((id) => `slot:${id}`),
        first: first(total),
        serverNow: SERVER_NOW,
        frameClassName: FRAME,
      }),
    );

  it('제목에는 전체 수를 적고, 20개보다 많으면 [더 보기]가 있다', () => {
    expect(html(55)).toContain('마감된 매물 55개');
    expect(html(55)).toContain('커트 20번');
    expect(html(55)).toContain(more);
  });

  it('20개까지면 다 보이고 [더 보기]가 없다', () => {
    expect(html(20)).toContain('마감된 매물 20개');
    expect(html(20)).not.toContain('더 보기');
  });
});

describe('팔로우한 샵 목록', () => {
  const html = (total: number) =>
    renderToStaticMarkup(
      createElement(InterestShopList, {
        order: numbers(total).map(String),
        first: first(total).map((item) => ({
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
        frameClassName: FRAME,
      }),
    );

  it('20곳보다 많으면 [더 보기]가 있고, 20곳까지면 없다', () => {
    expect(html(21)).toContain('테스트 미용실 20');
    expect(html(21)).toContain(more);
    expect(html(20)).toContain('테스트 미용실 20');
    expect(html(20)).not.toContain('더 보기');
  });
});
