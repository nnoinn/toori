// 시간대 매물 고객 화면 값 계산 (#308 ②). 서비스마다 시작 가능 시각, 목록 카드 요약(꽉 참·필터)을 본다.
// 시작 시각 계산 자체(30분 단위·끝·지난 시각·겹침)는 starts.test.ts가 본다.

import { describe, expect, it } from 'vitest';

import { EMPTY_FILTERS } from '@/features/map/filters';
import { kstToUtc } from '@/lib/time';

import { parseSearchKeyword } from '@/features/map/search';

import {
  viewsMatchingKeyword,
  windowCardSummary,
  type WindowMenuRow,
  windowMenuViews,
} from './view';

/** 2026-11-13(금) 한국 시간 'HH:MM' */
const at = (hm: string) => {
  const [hour, minute] = hm.split(':').map(Number);
  return kstToUtc({ year: 2026, month: 11, day: 13, hour, minute });
};
const iso = (hm: string) => at(hm).toISOString();

const WINDOW = { start: at('13:00'), end: at('18:00') };
const NOW = at('09:00');

// 판매가 = 정가 × (1 − 할인율)(CLAUDE.md, S-203): 20,000원 30% → 14,000원, 80,000원 20% → 64,000원
const CUT: WindowMenuRow = {
  menuId: '11111111-1111-4111-8111-111111111111',
  serviceType: 'cut',
  name: '커트',
  description: null,
  durationMinutes: 60,
  listPrice: 20_000,
  discountRate: 30,
  salePrice: 14_000,
  designerName: null,
  extraOptions: [],
};
const PERM: WindowMenuRow = {
  menuId: '22222222-2222-4222-8222-222222222222',
  serviceType: 'perm',
  name: '펌',
  description: '디지털 펌',
  durationMinutes: 180,
  listPrice: 80_000,
  discountRate: 20,
  salePrice: 64_000,
  designerName: null,
  extraOptions: [],
};
// 20,000원 50% → 10,000원(커트보다 할인율이 크고 판매가가 낮다). 4시간이라 14:30 뒤에 시작하면 18:00 안에 끝나지 않는다
const COLOR: WindowMenuRow = {
  menuId: '33333333-3333-4333-8333-333333333333',
  serviceType: 'color',
  name: '염색',
  description: null,
  durationMinutes: 240,
  listPrice: 20_000,
  discountRate: 50,
  salePrice: 10_000,
  designerName: null,
  extraOptions: [],
};

describe('windowMenuViews', () => {
  it('서비스마다 올릴 때 값 그대로와, 차 있는 시간을 뺀 시작·끝 시각을 받은 순서대로 준다', () => {
    const views = windowMenuViews({
      window: WINDOW,
      menus: [CUT, PERM],
      occupied: [{ start: at('13:00'), end: at('16:00') }],
      now: NOW,
    });
    expect(views.map((view) => view.menu)).toEqual([
      {
        ...CUT,
        starts: [
          { startAt: iso('16:00'), endAt: iso('17:00') },
          { startAt: iso('16:30'), endAt: iso('17:30') },
          { startAt: iso('17:00'), endAt: iso('18:00') },
        ],
      },
      // 펌 3시간은 16:00~18:00에 들어가지 않는다
      { ...PERM, starts: [] },
    ]);
    expect(views[0].startRanges.map((range) => range.start)).toEqual([
      at('16:00'),
      at('16:30'),
      at('17:00'),
    ]);
  });
});

describe('windowCardSummary', () => {
  const views = (occupied: { start: Date; end: Date }[], now = NOW) =>
    windowMenuViews({ window: WINDOW, menus: [CUT, PERM], occupied, now });

  it('남은 시간에 들어가는 서비스만 세고, 가장 큰 할인율·가장 낮은 판매가·가장 빠른 시작을 준다', () => {
    expect(windowCardSummary(views([]), EMPTY_FILTERS)).toEqual({
      menuCount: 2,
      firstMenuName: '커트',
      maxDiscountRate: 30,
      minSalePrice: 14_000,
      earliestStart: at('13:00'),
    });
    // 13:00~16:00이 차면 펌은 들어가지 않아서 커트만 센다
    expect(
      windowCardSummary(views([{ start: at('13:00'), end: at('16:00') }]), EMPTY_FILTERS),
    ).toEqual({
      menuCount: 1,
      firstMenuName: '커트',
      maxDiscountRate: 30,
      minSalePrice: 14_000,
      earliestStart: at('16:00'),
    });
    // 들어가지 않는 서비스(염색 50%·10,000원)는 첫 서비스·할인율·판매가에서도 뺀다
    const colorFull = windowMenuViews({
      window: WINDOW,
      menus: [COLOR, CUT],
      occupied: [{ start: at('13:00'), end: at('14:30') }],
      now: NOW,
    });
    expect(windowCardSummary(colorFull, EMPTY_FILTERS)).toEqual({
      menuCount: 1,
      firstMenuName: '커트',
      maxDiscountRate: 30,
      minSalePrice: 14_000,
      earliestStart: at('14:30'),
    });
  });

  it('남은 시간에 들어가는 서비스가 없으면(꽉 참) null', () => {
    expect(
      windowCardSummary(views([{ start: at('13:00'), end: at('18:00') }]), EMPTY_FILTERS),
    ).toBeNull();
    // 끝나기 1시간 전(17:00)이 지나면 커트도 들어가지 않는다
    expect(windowCardSummary(views([], at('17:00')), EMPTY_FILTERS)).toBeNull();
  });

  it('필터를 걸면 요약은 필터에 맞는 서비스로만 계산한다(고른 조건과 다른 서비스·가격이 보이지 않게, #370 리뷰)', () => {
    // 14:00~14:30이 차면 커트는 13:00부터, 펌(3시간)은 14:30부터 들어간다
    const busy = views([{ start: at('14:00'), end: at('14:30') }]);
    expect(windowCardSummary(busy, EMPTY_FILTERS)).toEqual({
      menuCount: 2,
      firstMenuName: '커트',
      maxDiscountRate: 30,
      minSalePrice: 14_000,
      earliestStart: at('13:00'),
    });
    expect(windowCardSummary(busy, { ...EMPTY_FILTERS, services: ['perm'] })).toEqual({
      menuCount: 1,
      firstMenuName: '펌',
      maxDiscountRate: 20,
      minSalePrice: 64_000,
      earliestStart: at('14:30'),
    });
  });

  it('필터에 맞는 남은 서비스가 하나도 없으면 null', () => {
    expect(windowCardSummary(views([]), { ...EMPTY_FILTERS, services: ['color'] })).toBeNull();
    // 펌이 들어가지 않으면 펌 필터에는 맞는 서비스가 없다
    expect(
      windowCardSummary(views([{ start: at('13:00'), end: at('16:00') }]), {
        ...EMPTY_FILTERS,
        services: ['perm'],
      }),
    ).toBeNull();
    expect(windowCardSummary(views([]), { ...EMPTY_FILTERS, minDiscount: 40 })).toBeNull();
  });
});

describe('viewsMatchingKeyword (검색어 C-210, #628)', () => {
  const views = windowMenuViews({
    window: WINDOW,
    menus: [CUT, PERM, COLOR],
    occupied: [],
    now: NOW,
  });
  const names = (keyword: string | null) =>
    viewsMatchingKeyword(
      views,
      '샘플 헤어 중앙역점',
      keyword ? parseSearchKeyword(keyword) : null,
    ).map((view) => view.menu.name);

  it('검색어가 없으면 서비스를 모두 그대로 준다', () => {
    expect(names(null)).toEqual(['커트', '펌', '염색']);
  });

  it('샵 이름만으로 검색어가 모두 맞으면 그 시간대의 서비스를 모두 준다', () => {
    expect(names('샘플')).toEqual(['커트', '펌', '염색']);
    expect(names('샘플 중앙역')).toEqual(['커트', '펌', '염색']);
  });

  it('원장님이 정한 서비스 이름만 맞아도, 서비스 종류 이름만 맞아도 그 서비스를 준다', () => {
    const custom = windowMenuViews({
      window: WINDOW,
      menus: [
        { ...CUT, name: '남성 투블럭' },
        { ...COLOR, name: '디자인 컬러' },
      ],
      occupied: [],
      now: NOW,
    });
    const pick = (text: string) =>
      viewsMatchingKeyword(custom, '샘플 헤어', parseSearchKeyword(text)).map(
        (view) => view.menu.name,
      );
    // 이름에만 있는 단어(서비스 종류 '커트'에는 없다)
    expect(pick('투블럭')).toEqual(['남성 투블럭']);
    // 서비스 종류 이름에만 있는 단어(이름 '디자인 컬러'에는 없다)
    expect(pick('염색')).toEqual(['디자인 컬러']);
  });

  it('샵 이름이 맞지 않으면 서비스 이름이나 서비스 종류 이름이 맞는 서비스만 준다', () => {
    // 서비스 이름
    expect(names('염색')).toEqual(['염색']);
    // 서비스 종류 이름(펌 종류는 이름이 '펌'이라 둘 다 맞는다. 커트 종류 '커트'도 같다)
    expect(names('커트')).toEqual(['커트']);
  });

  it('단어마다 샵 이름이나 그 서비스 중 한 곳에 있으면 맞는다("샘플 펌" → 펌만)', () => {
    expect(names('샘플 펌')).toEqual(['펌']);
    expect(names('중앙역 염색')).toEqual(['염색']);
  });

  it('단어 하나라도 어디에도 없으면 빈 목록이다(그 시간대는 목록에서 빠진다)', () => {
    expect(names('네일')).toEqual([]);
    expect(names('펌 네일')).toEqual([]);
    expect(
      windowCardSummary(
        viewsMatchingKeyword(views, '샘플 헤어 중앙역점', parseSearchKeyword('네일')),
        EMPTY_FILTERS,
      ),
    ).toBeNull();
  });

  it('카드 요약은 검색어에 맞는 서비스로만 만든다(첫 서비스·할인율·판매가)', () => {
    expect(
      windowCardSummary(
        viewsMatchingKeyword(views, '샘플 헤어 중앙역점', parseSearchKeyword('펌')),
        EMPTY_FILTERS,
      ),
    ).toEqual({
      menuCount: 1,
      firstMenuName: '펌',
      maxDiscountRate: 20,
      minSalePrice: 64_000,
      earliestStart: at('13:00'),
    });
  });
});
