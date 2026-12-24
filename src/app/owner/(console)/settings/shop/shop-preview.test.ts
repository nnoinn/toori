// 샵 정보 화면 옆 손님 화면 미리보기 값(#839 ②): 입력 칸의 지금 값과 저장된 값을 합쳐 손님 샵 프로필 모양으로 만든다
import { describe, expect, it } from 'vitest';

import type { ShopProfileInput } from './shop-profile';
import { shopProfilePreview } from './shop-preview';
import type { ShopPreviewBase } from './shop-preview-store';

const base: ShopPreviewBase = {
  shopId: 'shop-1',
  sigunguCode: '41273',
  lat: 37.32,
  lng: 126.83,
  instagramUrl: 'https://instagram.com/toori',
  naverPlaceUrl: null,
  imageUrls: ['https://example.test/main.jpg'],
  menus: [
    {
      menuId: 'menu-1',
      name: '커트',
      listPrice: 20000,
      designerName: null,
      serviceType: 'cut',
      durationMinutes: 60,
      extraOptions: [],
    },
  ],
  designers: [
    { designerId: 'designer-1', name: '수아', title: '실장', intro: null, photoUrl: null },
  ],
  seller: {
    businessName: '투리 헤어',
    representativeName: '김원장',
    businessRegistrationNumber: '1234567890',
  },
  items: [],
};

const input = (overrides: Partial<ShopProfileInput> = {}): ShopProfileInput => ({
  name: '투리 헤어',
  category: 'hair',
  phone: '031-123-4567',
  roadAddress: '경기 안산시 단원구 테스트로 1',
  addressDetail: '2층',
  description: '커트 잘하는 집이에요',
  hours: [
    { weekday: 0, closed: true, open: '', close: '' },
    { weekday: 1, closed: false, open: '10:00', close: '20:00' },
  ],
  ...overrides,
});

describe('shopProfilePreview (#839 ②)', () => {
  it('입력 칸 값은 저장하기 전 값 그대로, 나머지는 저장된 값으로 손님 샵 프로필 모양을 만든다', () => {
    expect(shopProfilePreview(base, input())).toEqual({
      shop: {
        shopId: 'shop-1',
        name: '투리 헤어',
        roadAddress: '경기 안산시 단원구 테스트로 1',
        addressDetail: '2층',
        phone: '031-123-4567',
        lat: 37.32,
        lng: 126.83,
        businessHours: [
          { weekday: 0, closed: true },
          { weekday: 1, open: '10:00', close: '20:00' },
        ],
        description: '커트 잘하는 집이에요',
        instagramUrl: 'https://instagram.com/toori',
        naverPlaceUrl: null,
      },
      category: '미용실',
      sigunguCode: '41273',
      imageUrls: ['https://example.test/main.jpg'],
      menus: base.menus,
      designers: base.designers,
      seller: {
        businessName: '투리 헤어',
        representativeName: '김원장',
        businessRegistrationNumber: '1234567890',
        roadAddress: '경기 안산시 단원구 테스트로 1',
        addressDetail: '2층',
        phone: '031-123-4567',
      },
    });
  });

  it('업종을 바꾸면 업종 이름이, 전화번호는 저장할 때처럼 하이픈 넣은 모양이 된다', () => {
    const preview = shopProfilePreview(base, input({ category: 'nail_lash', phone: '0315551234' }));
    expect(preview.category).toBe('네일·속눈썹');
    expect(preview.shop.phone).toBe('031-555-1234');
    expect(preview.seller.phone).toBe('031-555-1234');
  });

  it('아직 모양이 맞지 않는 전화번호는 적은 그대로, 빈 소개·상세 주소는 없음으로 보여 준다', () => {
    const preview = shopProfilePreview(
      base,
      input({ phone: ' 12345 ', description: '   ', addressDetail: '' }),
    );
    expect(preview.shop.phone).toBe('12345');
    expect(preview.shop.description).toBeNull();
    expect(preview.shop.addressDetail).toBeNull();
    expect(preview.seller.addressDetail).toBeNull();
  });

  it('여는·닫는 시각 중 하나만 적은 요일은 저장되지 않는 줄이라 빼고 일~토 순서로 보여 준다', () => {
    const preview = shopProfilePreview(
      base,
      input({
        hours: [
          { weekday: 3, closed: false, open: '11:00', close: '21:00' },
          { weekday: 2, closed: false, open: '10:00', close: '' },
          { weekday: 1, closed: false, open: '10:00', close: '20:00' },
        ],
      }),
    );
    expect(preview.shop.businessHours).toEqual([
      { weekday: 1, open: '10:00', close: '20:00' },
      { weekday: 3, open: '11:00', close: '21:00' },
    ]);
  });
});
