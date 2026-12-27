// 샵 프로필 '지금 매물'은 끝까지 볼 수 있다(C-309, #1012 손-2): 한 쪽(20개)보다 많으면 [더 보기]가 있다.
// 화면 전체를 서버에서 그린 HTML로 본다. 누른 뒤 붙는 모양은 shop-slot-pages.test.ts, 진짜로 누르는 것은 E2E가 본다.

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import type { ShopProfile } from '@/app/(customer)/(tabs)/shops/[shopId]/types';
import type { ListItem } from '@/features/map/slot-list/types';

import { ShopProfileView } from './shop-profile-view';

vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));

const SHOP_ID = '00000000-0000-4000-8000-000000000001';
const SERVER_NOW = '2026-12-26T01:00:00.000Z';

const PROFILE: ShopProfile = {
  shop: {
    shopId: SHOP_ID,
    name: '테스트 미용실',
    roadAddress: '경기 안산시 단원구 테스트로 1',
    addressDetail: null,
    phone: '000-0000-0000',
    lat: 37.32,
    lng: 126.83,
    businessHours: null,
    description: null,
    instagramUrl: null,
    naverPlaceUrl: null,
  },
  category: '미용실',
  sigunguCode: '41273',
  imageUrls: [],
  menus: [],
  designers: [],
  seller: {
    businessName: '테스트 상호',
    representativeName: '테스트 대표',
    businessRegistrationNumber: '1234567890',
    roadAddress: '경기 안산시 단원구 테스트로 1',
    addressDetail: null,
    phone: '000-0000-0000',
  },
};

const ITEMS = Array.from({ length: 20 }, (_, index): ListItem => ({
  kind: 'slot',
  slotId: `00000000-0000-4000-8000-${String(100 + index).padStart(12, '0')}`,
  shopId: SHOP_ID,
  shopName: '테스트 미용실',
  category: '미용실',
  menuName: `커트 ${index + 1}`,
  designerName: null,
  startAt: '2026-12-26T05:00:00.000Z',
  listPrice: 20000,
  salePrice: 14000,
  discountRate: 30,
  imageUrl: null,
  distanceMeters: null,
  badges: [],
}));

const html = (props: { nextCursor?: string | null; preview?: boolean }) =>
  renderToStaticMarkup(
    createElement(ShopProfileView, {
      profile: PROFILE,
      serverNow: SERVER_NOW,
      items: ITEMS,
      favorite: false,
      interestAlertAgreed: false,
      reported: false,
      customer: false,
      returnPath: `/shops/${SHOP_ID}`,
      ...props,
    }),
  );

describe('샵 프로필 지금 매물의 [더 보기]', () => {
  it('매물이 더 있으면 [더 보기]가 있고, 다 보였으면 없다', () => {
    expect(html({ nextCursor: 'next' })).toContain('>더 보기</button>');
    expect(html({ nextCursor: null })).not.toContain('더 보기');
  });

  it('원장님 화면 옆 미리보기는 눌러도 아무 일이 없는 칸이라 [더 보기]를 두지 않는다', () => {
    expect(html({ preview: true })).toContain('커트 20');
    expect(html({ preview: true })).not.toContain('더 보기');
  });
});
