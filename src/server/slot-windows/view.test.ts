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
/** 이미 차 있는 시간. 디자이너를 비우면 모든 서비스를 막는다(S-110) */
const busy = (start: string, end: string, designerId: string | null = null) => ({
  start: at(start),
  end: at(end),
  designerId,
});
const JISU = { designerName: '지수', designerId: 'designer-jisu' };
const MINJI = { designerName: '민지', designerId: 'designer-minji' };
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
  designerId: null,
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
  designerId: null,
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
  designerId: null,
  extraOptions: [],
};

describe('windowMenuViews', () => {
  it('서비스마다 올릴 때 값 그대로와, 차 있는 시간을 뺀 시작·끝 시각을 받은 순서대로 준다', () => {
    const views = windowMenuViews({
      window: WINDOW,
      menus: [CUT, PERM],
      occupied: [busy('13:00', '16:00')],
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

  it('서비스마다 그 디자이너와 같은 묶음의 차 있는 시간만 뺀다(S-110 2-2 예: A 커트 13~14시 예약이면 B 서비스는 그대로)', () => {
    const jisuCut = { ...CUT, ...JISU };
    const minjiCut = {
      ...CUT,
      menuId: '44444444-4444-4444-8444-444444444444',
      ...MINJI,
    };
    const blankCut = { ...CUT, menuId: '55555555-5555-4555-8555-555555555555' };
    const starts = (occupied: ReturnType<typeof busy>[]) =>
      windowMenuViews({
        window: WINDOW,
        menus: [jisuCut, minjiCut, blankCut],
        occupied,
        now: NOW,
      }).map((view) => view.startRanges.map((range) => range.start.getTime()));
    const all = starts([])[0];
    const without = (...hms: string[]) =>
      all.filter((time) => !hms.some((hm) => at(hm).getTime() === time));

    // 지수의 13~14시 예약: 지수 서비스와 이름이 빈 서비스만 13:00·13:30 시작이 빠지고, 민지는 그대로
    expect(starts([busy('13:00', '14:00', JISU.designerId)])).toEqual([
      without('13:00', '13:30'),
      all,
      without('13:00', '13:30'),
    ]);
    // 이름이 빈 매물의 예약은 모든 서비스를 막는다(1인 샵은 지금과 같다)
    expect(starts([busy('13:00', '14:00')])).toEqual([
      without('13:00', '13:30'),
      without('13:00', '13:30'),
      without('13:00', '13:30'),
    ]);
  });
});

describe('windowCardSummary', () => {
  const views = (occupied: ReturnType<typeof busy>[], now = NOW) =>
    windowMenuViews({ window: WINDOW, menus: [CUT, PERM], occupied, now });

  it('남은 시간에 들어가는 서비스만 세고, 가장 큰 할인율·가장 낮은 판매가·가장 빠른 시작을 준다', () => {
    expect(windowCardSummary(views([]), EMPTY_FILTERS)).toEqual({
      menuCount: 2,
      firstMenuName: '커트',
      designerNames: [],
      maxDiscountRate: 30,
      minSalePrice: 14_000,
      earliestStart: at('13:00'),
    });
    // 13:00~16:00이 차면 펌은 들어가지 않아서 커트만 센다
    expect(windowCardSummary(views([busy('13:00', '16:00')]), EMPTY_FILTERS)).toEqual({
      menuCount: 1,
      firstMenuName: '커트',
      designerNames: [],
      maxDiscountRate: 30,
      minSalePrice: 14_000,
      earliestStart: at('16:00'),
    });
    // 들어가지 않는 서비스(염색 50%·10,000원)는 첫 서비스·할인율·판매가에서도 뺀다
    const colorFull = windowMenuViews({
      window: WINDOW,
      menus: [COLOR, CUT],
      occupied: [busy('13:00', '14:30')],
      now: NOW,
    });
    expect(windowCardSummary(colorFull, EMPTY_FILTERS)).toEqual({
      menuCount: 1,
      firstMenuName: '커트',
      designerNames: [],
      maxDiscountRate: 30,
      minSalePrice: 14_000,
      earliestStart: at('14:30'),
    });
  });

  it('남은 시간에 들어가는 서비스가 없으면(꽉 참) null', () => {
    expect(windowCardSummary(views([busy('13:00', '18:00')]), EMPTY_FILTERS)).toBeNull();
    // 끝나기 1시간 전(17:00)이 지나면 커트도 들어가지 않는다
    expect(windowCardSummary(views([], at('17:00')), EMPTY_FILTERS)).toBeNull();
  });

  it('필터를 걸면 요약은 필터에 맞는 서비스로만 계산한다(고른 조건과 다른 서비스·가격이 보이지 않게, #370 리뷰)', () => {
    // 14:00~14:30이 차면 커트는 13:00부터, 펌(3시간)은 14:30부터 들어간다
    const halfHour = views([busy('14:00', '14:30')]);
    expect(windowCardSummary(halfHour, EMPTY_FILTERS)).toEqual({
      menuCount: 2,
      firstMenuName: '커트',
      designerNames: [],
      maxDiscountRate: 30,
      minSalePrice: 14_000,
      earliestStart: at('13:00'),
    });
    expect(windowCardSummary(halfHour, { ...EMPTY_FILTERS, services: ['perm'] })).toEqual({
      menuCount: 1,
      firstMenuName: '펌',
      designerNames: [],
      maxDiscountRate: 20,
      minSalePrice: 64_000,
      earliestStart: at('14:30'),
    });
  });

  it('시간을 고르면 가장 빠른 시작도 고른 시간 안에서 고른다. 고르지 않으면 가장 이른 시작이다(WINDOW-15, #1023 서-21)', () => {
    // 09:00~21:00에 여는 시간대. 오전은 12시 전, 오후는 12~18시, 저녁은 18시부터다
    const allDay = (occupied: ReturnType<typeof busy>[] = []) =>
      windowMenuViews({
        window: { start: at('09:00'), end: at('21:00') },
        menus: [CUT, PERM],
        occupied,
        now: at('08:00'),
      });
    const earliest = (
      filters: Partial<typeof EMPTY_FILTERS>,
      occupied?: ReturnType<typeof busy>[],
    ) => windowCardSummary(allDay(occupied), { ...EMPTY_FILTERS, ...filters })?.earliestStart;
    expect(earliest({})).toEqual(at('09:00'));
    expect(earliest({ times: ['morning'] })).toEqual(at('09:00'));
    expect(earliest({ times: ['afternoon'] })).toEqual(at('12:00'));
    expect(earliest({ times: ['evening'] })).toEqual(at('18:00'));
    expect(earliest({ times: ['evening', 'afternoon'] })).toEqual(at('12:00'));
    // 12:00~13:30이 차면 오후의 첫 시작은 13:30
    expect(earliest({ times: ['afternoon'] }, [busy('12:00', '13:30')])).toEqual(at('13:30'));
    // 14:00~14:30이 차면 커트는 12시부터, 펌(3시간)은 11시와 14:30부터다. 펌만 고르면 오후의 첫 시작은 14:30
    const halfHour = [busy('14:00', '14:30')];
    expect(earliest({ times: ['afternoon'] }, halfHour)).toEqual(at('12:00'));
    expect(earliest({ times: ['afternoon'], services: ['perm'] }, halfHour)).toEqual(at('14:30'));
    // 서비스마다 시작이 다르면 그중 가장 빠른 것: 지수가 12~15시에 차면 지수 커트는 15시부터, 뒤에 적힌 민지 펌은 12시부터다
    const jisuBusy = windowMenuViews({
      window: { start: at('09:00'), end: at('21:00') },
      menus: [
        { ...CUT, ...JISU },
        { ...PERM, ...MINJI },
      ],
      occupied: [busy('12:00', '15:00', JISU.designerId)],
      now: at('08:00'),
    });
    expect(windowCardSummary(jisuBusy, { ...EMPTY_FILTERS, times: ['afternoon'] })).toMatchObject({
      menuCount: 2,
      earliestStart: at('12:00'),
    });
  });

  it('밤 12시를 넘기는 시간대에서 오전을 고르면 다음 날 0시부터다(WINDOW-15)', () => {
    const nextDay = kstToUtc({ year: 2026, month: 11, day: 14, hour: 0, minute: 0 });
    const night = windowMenuViews({
      window: { start: at('20:00'), end: new Date(nextDay.getTime() + 2 * 60 * 60 * 1000) },
      menus: [CUT],
      occupied: [],
      now: NOW,
    });
    expect(windowCardSummary(night, { ...EMPTY_FILTERS, times: ['morning'] })).toMatchObject({
      earliestStart: nextDay,
    });
  });

  it('필터에 맞는 남은 서비스가 하나도 없으면 null', () => {
    expect(windowCardSummary(views([]), { ...EMPTY_FILTERS, services: ['color'] })).toBeNull();
    // 펌이 들어가지 않으면 펌 필터에는 맞는 서비스가 없다
    expect(
      windowCardSummary(views([busy('13:00', '16:00')]), {
        ...EMPTY_FILTERS,
        services: ['perm'],
      }),
    ).toBeNull();
    expect(windowCardSummary(views([]), { ...EMPTY_FILTERS, minDiscount: 40 })).toBeNull();
  });
});

describe('windowCardSummary 디자이너 이름 (S-110, #706)', () => {
  // 지수 커트·민지 펌·이름 없는 염색·지수 커트(두 번째)
  const JISU_CUT = { ...CUT, ...JISU };
  const MINJI_PERM = { ...PERM, ...MINJI };
  const JISU_CUT2 = {
    ...CUT,
    menuId: '44444444-4444-4444-8444-444444444444',
    ...JISU,
  };
  const summaryOf = (
    menus: WindowMenuRow[],
    occupied: ReturnType<typeof busy>[] = [],
    filters = EMPTY_FILTERS,
  ) => windowCardSummary(windowMenuViews({ window: WINDOW, menus, occupied, now: NOW }), filters);

  it('센 서비스의 디자이너 이름을 서비스 순서대로, 같은 이름은 한 번, 이름이 빈 서비스는 빼고 준다', () => {
    expect(summaryOf([JISU_CUT, COLOR, MINJI_PERM, JISU_CUT2])?.designerNames).toEqual([
      '지수',
      '민지',
    ]);
    expect(summaryOf([CUT, COLOR])?.designerNames).toEqual([]);
  });

  it('남은 시간에 들어가지 않거나 필터에 맞지 않아 세지 않은 서비스의 디자이너는 뺀다', () => {
    // 13:00~16:00이 차면 3시간짜리 민지 펌은 들어가지 않는다
    expect(summaryOf([JISU_CUT, MINJI_PERM], [busy('13:00', '16:00')])?.designerNames).toEqual([
      '지수',
    ]);
    expect(
      summaryOf([JISU_CUT, MINJI_PERM], [], { ...EMPTY_FILTERS, services: ['perm'] })
        ?.designerNames,
    ).toEqual(['민지']);
  });
});

describe('viewsMatchingKeyword 디자이너 이름 (S-110, #706)', () => {
  const views = windowMenuViews({
    window: WINDOW,
    menus: [{ ...CUT, ...JISU }, { ...PERM, ...MINJI }, COLOR],
    occupied: [],
    now: NOW,
  });
  const names = (keyword: string) =>
    viewsMatchingKeyword(views, '샘플 헤어 중앙역점', parseSearchKeyword(keyword)).map(
      (view) => view.menu.name,
    );

  it('디자이너 이름으로 찾으면 그 디자이너의 서비스만, 다른 곳과 섞어 쓸 수 있고 이름이 빈 서비스는 맞지 않는다', () => {
    expect(names('지수')).toEqual(['커트']);
    expect(names('민지 펌')).toEqual(['펌']);
    expect(names('샘플 민지')).toEqual(['펌']);
    expect(names('지수 펌')).toEqual([]);
    expect(names('하늘')).toEqual([]);
  });

  it('카드 요약은 그 디자이너의 서비스로만 만든다', () => {
    expect(
      windowCardSummary(
        viewsMatchingKeyword(views, '샘플 헤어 중앙역점', parseSearchKeyword('민지')),
        EMPTY_FILTERS,
      ),
    ).toEqual({
      menuCount: 1,
      firstMenuName: '펌',
      designerNames: ['민지'],
      maxDiscountRate: 20,
      minSalePrice: 64_000,
      earliestStart: at('13:00'),
    });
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
      designerNames: [],
      maxDiscountRate: 20,
      minSalePrice: 64_000,
      earliestStart: at('13:00'),
    });
  });
});
