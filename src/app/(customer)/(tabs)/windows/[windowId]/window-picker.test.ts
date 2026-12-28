// 시간대 상세의 고르기(#308) 그리기를 서버가 그린 HTML로 본다(#1012 손 점검)

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import type { SlotWindowDetail } from '@/server/slot-windows';

vi.mock('next/navigation', () => ({ unstable_rethrow: vi.fn(), useRouter: () => ({}) }));
vi.mock('@/server/slot-windows/actions', () => ({ holdWindowSlot: vi.fn() }));
vi.mock('./actions', () => ({ checkWindowHolds: vi.fn() }));
vi.mock('@/server/payments/checkout', () => ({
  getMyHold: vi.fn(),
  holdSlot: vi.fn(),
  releaseHold: vi.fn(),
}));

const { WindowPicker } = await import('./window-picker');

const START = '2099-01-02T05:00:00.000Z';
const NEXT_START = '2099-01-02T05:30:00.000Z';

function menu(menuId: string, name: string): SlotWindowDetail['menus'][number] {
  return {
    menuId,
    name,
    serviceType: 'cut',
    description: null,
    durationMinutes: 60,
    listPrice: 30000,
    discountRate: 30,
    salePrice: 21000,
    designerName: null,
    designerId: null,
    extraOptions: [],
    starts: [
      { startAt: START, endAt: '2099-01-02T06:00:00.000Z' },
      { startAt: NEXT_START, endAt: '2099-01-02T06:30:00.000Z' },
    ],
  };
}

const WINDOW: SlotWindowDetail = {
  windowId: '00000000-0000-4000-8000-000000000001',
  shop: {
    shopId: '00000000-0000-4000-8000-000000000002',
    name: '샘플 미용실',
    roadAddress: '경기 안산시 단원구 샘플로 1',
    addressDetail: null,
    phone: '031-000-0000',
    lat: 37.31,
    lng: 126.83,
    businessHours: null,
    description: null,
    instagramUrl: null,
    naverPlaceUrl: null,
  },
  imageUrls: [],
  startAt: START,
  endAt: '2099-01-02T07:00:00.000Z',
  newCustomerOnly: false,
  menus: [menu('m1', '여성 커트'), menu('m2', '남성 커트')],
  serverNow: '2099-01-01T05:00:00.000Z',
};

describe('WindowPicker', () => {
  it('다른 사이트에 갔다가 [뒤로] 오면 브라우저가 서비스·시작 시각의 선택 표시만 되살리지 않게 한다(고른 것처럼 보이는데 버튼은 막혀 있고 다시 눌러도 열리지 않는다)', () => {
    const html = renderToStaticMarkup(
      createElement(WindowPicker, { window: WINDOW, holdPauseLabel: null }),
    );
    const inputs = html.match(/<input[^>]*type="radio"[^>]*>/g) ?? [];
    // 서비스 2칸과 고른 서비스의 시작 시각 2칸
    expect(inputs).toHaveLength(4);
    for (const input of inputs) expect(input).toMatch(/autocomplete="off"/i);
  });
});
