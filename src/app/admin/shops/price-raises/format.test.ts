// 정가 확인(A-113) 화면 문구
// 기댓값의 근거: 12/22 강규민 승인 계획(30,000원 → 40,000원, 30% 할인이면 28,000원이라 실제로는 2,000원만 싸다)

import { describe, expect, it } from 'vitest';

import type { PriceRaise } from '@/server/admin/price-raises-store';

import {
  priceChangeText,
  priceRaisedText,
  priceRaiseRowView,
  priceRaisesHref,
  toPriceRaiseParams,
  realDiscountText,
} from './format';

const NOW = new Date('2026-12-22T05:00:00Z');
const ROW: PriceRaise = {
  menuId: 'menu-1',
  menuName: '여성 커트',
  shopId: 'shop-1',
  shopName: '샘플 헤어',
  naverPlaceUrl: 'https://naver.me/abc123',
  previousListPrice: 30000,
  raisedAt: new Date('2026-12-20T01:00:00Z'),
  listPrice: 40000,
  discountRate: 30,
  salePrice: 28000,
  at: new Date('2026-12-20T05:30:00Z'),
  edited: false,
  listingCount: 1,
  lastCheck: null,
  needsCheck: true,
};

describe('정가 확인 문구 (A-113)', () => {
  it('쪽 주소는 2쪽부터 쪽을 적는다(#1010)', () => {
    expect(priceRaisesHref({ page: 1 })).toBe('/admin/shops/price-raises');
    expect(priceRaisesHref({ page: 2 })).toBe('/admin/shops/price-raises?page=2');
  });

  it('고른 지역과 정렬은 주소에 남고, 그 주소를 다시 읽으면 같은 조건이다. 처음에는 늦게 올린 것부터이고, 모르는 값은 거르지 않는다(#1075)', () => {
    const params = toPriceRaiseParams({ region: '41271', sort: 'listed_asc', page: '2' });
    const href = priceRaisesHref(params);
    expect(href).toBe('/admin/shops/price-raises?region=41271&sort=listed_asc&page=2');
    const search = Object.fromEntries(new URL(href, 'https://t.test').searchParams);
    expect(toPriceRaiseParams(search)).toEqual(params);

    const initial = { region: null, sort: 'listed_desc', page: 1 };
    expect(toPriceRaiseParams({})).toEqual(initial);
    expect(toPriceRaiseParams({ region: '1', sort: 'shop_asc', page: 'x' })).toEqual(initial);
    expect(priceRaisesHref(initial)).toBe('/admin/shops/price-raises');
  });

  it('정가가 바뀐 모양은 "예전 → 지금"이고, 첫 화면 카드에는 오른 금액만 적는다', () => {
    expect(priceChangeText(ROW)).toBe('30,000원 → 40,000원');
    expect(priceRaisedText(ROW)).toBe('+10,000원');
  });

  it('할인가를 예전 정가와 견줘 얼마나 싼지, 같은지, 비싼지 적고 비율은 내린다', () => {
    expect(realDiscountText(ROW)).toBe('예전 정가보다 2,000원(6%) 싸요');
    expect(realDiscountText({ previousListPrice: 28000, salePrice: 28000 })).toBe(
      '예전 정가와 같아요',
    );
    expect(realDiscountText({ previousListPrice: 25000, salePrice: 28000 })).toBe(
      '예전 정가보다 3,000원 비싸요',
    );
  });

  it('확인하지 않은 줄: 한국 시각, 할인가와 할인율, 매물이 하나면 수를 적지 않는다', () => {
    expect(priceRaiseRowView(NOW, ROW)).toEqual({
      menuId: 'menu-1',
      menuName: '여성 커트',
      shopId: 'shop-1',
      shopName: '샘플 헤어',
      naver: { label: '네이버에서 보기', href: 'https://naver.me/abc123' },
      priceChange: '30,000원 → 40,000원',
      raisedAt: '2026-12-20 10:00',
      listedAt: '2026-12-20 14:30',
      listingCount: null,
      sale: '28,000원 (30% 할인)',
      realDiscount: '예전 정가보다 2,000원(6%) 싸요',
      notCheaper: false,
      lastCheck: null,
      needsCheck: true,
      seenAt: '2026-12-20T05:30:00.000Z',
    });
  });

  it('올린 뒤 고친 매물은 고친 때를 모른다고 적고, 여러 개면 수를, 예전 정가보다 싸지 않으면 강조한다', () => {
    const view = priceRaiseRowView(NOW, {
      ...ROW,
      edited: true,
      listingCount: 3,
      previousListPrice: 28000,
    });
    expect(view.listedAt).toBe('정가를 올린 뒤 매물을 고침');
    expect(view.listingCount).toBe('의심 매물 3개');
    expect(view.notCheaper).toBe(true);
  });

  it('확인한 줄: 며칠 전·운영자 이름·메모를 보여 주고, 이름이 없으면 며칠 전만 적는다', () => {
    const at = new Date('2026-12-21T02:00:00Z');
    const checked = { ...ROW, needsCheck: false };
    expect(
      priceRaiseRowView(NOW, {
        ...checked,
        lastCheck: { at, adminName: '가 운영자', memo: '재료값이 오름' },
      }).lastCheck,
    ).toEqual({ text: '1일 전 · 가 운영자', title: '2026-12-21 11:00', memo: '재료값이 오름' });
    expect(
      priceRaiseRowView(NOW, { ...checked, lastCheck: { at, adminName: null, memo: null } })
        .lastCheck,
    ).toEqual({ text: '1일 전', title: '2026-12-21 11:00', memo: null });
  });
});
