// 예약 확인(J10) 그리기를 서버가 그린 HTML로 본다(#1012 37·40·41번)

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import type { SlotDetail } from '@/app/(customer)/(tabs)/slots/[slotId]/types';
import type { MyHold } from '@/server/payments/types';

vi.mock('next/navigation', () => ({ unstable_rethrow: vi.fn(), useRouter: () => ({}) }));
vi.mock('@portone/browser-sdk/v2', () => ({ default: { requestPayment: vi.fn() } }));
vi.mock('@/server/payments/checkout', () => ({
  previewCheckoutAmount: vi.fn(),
  releaseHold: vi.fn(),
  startPayment: vi.fn(),
}));
vi.mock('@/server/coupons/coupons', () => ({ getMyCoupons: vi.fn() }));
vi.mock('@/app/(customer)/(tabs)/me/actions', () => ({ updateMyPhone: vi.fn() }));

const { CheckoutView, HoldEnded } = await import('./checkout-view');

const SLOT_ID = '00000000-0000-4000-8000-000000000001';
const OPTIONS = [
  { id: 'o1', name: '어깨 아래 기장', amount: 5000, group: '기장' },
  { id: 'o2', name: '가슴 아래 기장', amount: 10000, group: '기장' },
  { id: 'o3', name: '클리닉', amount: 3000 },
];
const AMOUNT = { salePrice: 21000, optionsAmount: 0, bookingAmount: 21000, couponAmount: 0 };

const SLOT: SlotDetail = {
  slotId: SLOT_ID,
  windowId: null,
  availability: 'mine',
  badges: [],
  startAt: '2099-01-02T05:00:00.000Z',
  listPrice: 30000,
  salePrice: 21000,
  discountRate: 30,
  menu: {
    name: '여성 커트',
    serviceType: '커트',
    description: null,
    durationMinutes: 60,
    designerName: null,
    extraOptions: OPTIONS,
  },
  designer: null,
  shopCategory: '미용실',
  sigunguCode: '41273',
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
};

const HOLD: MyHold = {
  slotId: SLOT_ID,
  holdExpiresAt: '2099-01-01T00:10:00.000Z',
  serverNow: '2099-01-01T00:00:00.000Z',
  ...AMOUNT,
  amount: 21000,
  extraOptions: OPTIONS,
};

function shown() {
  return renderToStaticMarkup(
    createElement(CheckoutView, {
      slot: SLOT,
      hold: HOLD,
      bookerName: '샘플 손님',
      phone: '010-0000-0000',
      coupons: [
        { couponId: 'c1', amount: 3000, expiresAt: '2099-03-01T15:00:00.000Z', applicable: true },
      ],
      initialCoupon: { couponId: 'c1', amount: { ...AMOUNT, couponAmount: 3000, amount: 18000 } },
      paymentPauseLabel: null,
    }),
  );
}

describe('CheckoutView', () => {
  it('결제창에 갔다가 [뒤로] 오면 브라우저가 옵션·쿠폰·동의 칸의 체크만 되살리지 않게 한다(고른 것처럼 보이는데 결제 금액과 버튼은 처음 상태가 된다)', () => {
    const inputs = shown().match(/<input[^>]*type="(?:checkbox|radio)"[^>]*>/g) ?? [];
    // 옵션 4칸(묶음의 '고르지 않음'과 두 기장, 따로 고르는 클리닉), 쿠폰 2칸('쓰지 않음'과 쿠폰), 필수 동의 2칸
    expect(inputs).toHaveLength(8);
    for (const input of inputs) expect(input).toMatch(/autocomplete="off"/i);
  });
});

describe('HoldEnded', () => {
  const ended = (reservationId: string | null) =>
    renderToStaticMarkup(createElement(HoldEnded, { slotId: SLOT_ID, reservationId }));

  it('이 매물을 이미 예약했으면(다른 탭에서 결제, 결제 뒤 [뒤로]) 다시 예약하라고 하지 않고 그 예약 상세로 보낸다', () => {
    const shownHtml = ended('r1');
    expect(shownHtml).toContain('이미 예약한 매물이에요');
    expect(shownHtml).toContain('href="/reservations/r1"');
    expect(shownHtml).toContain('예약 상세 보기');
    expect(shownHtml).not.toContain(`href="/slots/${SLOT_ID}"`);
  });

  it('예약하지 않았으면 지금처럼 매물 화면에서 다시 예약하라고 한다', () => {
    const shownHtml = ended(null);
    expect(shownHtml).toContain('결제할 수 있는 상태가 아니에요');
    expect(shownHtml).toContain(`href="/slots/${SLOT_ID}"`);
    expect(shownHtml).not.toContain('/reservations/');
  });
});
