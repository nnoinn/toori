// 시간대 매물 시작 가능 시각·상태·필터 계산 (#308). 경계와 차 있는 시간, 지난 시각을 본다.

import { describe, expect, it } from 'vitest';

import { EMPTY_FILTERS } from '@/features/map/filters';
import { kstToUtc } from '@/lib/time';

import {
  busyFor,
  menusMatchingFilters,
  sameDesignerGroup,
  windowStarts,
  windowStatus,
} from './starts';

/** 2026-11-13(금) 한국 시간 'HH:MM' */
const at = (hm: string) => {
  const [hour, minute] = hm.split(':').map(Number);
  return kstToUtc({ year: 2026, month: 11, day: 13, hour, minute });
};
const hm = (date: Date) =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Seoul',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);

const WINDOW = { start: at('13:00'), end: at('18:00') };
const BEFORE = at('09:00');

describe('windowStarts', () => {
  it('#308 예: 펌 2시간, 13:00~18:00이면 시작은 30분마다 16:00까지', () => {
    const starts = windowStarts({
      window: WINDOW,
      durationMinutes: 120,
      occupied: [],
      now: BEFORE,
    });
    expect(starts.map((start) => hm(start.start))).toEqual([
      '13:00',
      '13:30',
      '14:00',
      '14:30',
      '15:00',
      '15:30',
      '16:00',
    ]);
    expect(hm(starts.at(-1)!.end)).toBe('18:00');
  });

  it('이미 차 있는 시간과 겹치는 시작은 뺀다(끝과 시작이 맞닿으면 괜찮다)', () => {
    const occupied = [{ start: at('14:00'), end: at('15:00') }];
    const starts = windowStarts({ window: WINDOW, durationMinutes: 60, occupied, now: BEFORE });
    expect(starts.map((start) => hm(start.start))).toEqual([
      '13:00',
      '15:00',
      '15:30',
      '16:00',
      '16:30',
      '17:00',
    ]);
  });

  it('새 예약은 시작 20분 전까지만: 딱 20분 남은 시작부터 빼고, 지난 시작도 뺀다(#931)', () => {
    const startsAt = (now: string) =>
      windowStarts({ window: WINDOW, durationMinutes: 60, occupied: [], now: at(now) }).map(
        (start) => hm(start.start),
      );
    expect(startsAt('15:39')).toEqual(['16:00', '16:30', '17:00']);
    expect(startsAt('15:40')).toEqual(['16:30', '17:00']);
    expect(startsAt('16:00')).toEqual(['16:30', '17:00']);
    expect(startsAt('16:40')).toEqual([]);
  });

  it('소요 시간이 0이면 시작할 수 없다', () => {
    expect(windowStarts({ window: WINDOW, durationMinutes: 0, occupied: [], now: BEFORE })).toEqual(
      [],
    );
  });

  it('소요 시간이 시간대보다 길면 시작할 수 없다', () => {
    expect(
      windowStarts({ window: WINDOW, durationMinutes: 330, occupied: [], now: BEFORE }),
    ).toEqual([]);
  });
});

describe('windowStatus', () => {
  const base = {
    status: 'published' as const,
    publishAt: at('08:00'),
    window: WINDOW,
    menus: [
      { durationMinutes: 60, designerId: null },
      { durationMinutes: 120, designerId: null },
    ],
    occupied: [],
    now: BEFORE,
  };

  it('게시중이고 남은 시간에 들어가는 서비스가 있으면 published', () => {
    expect(windowStatus(base)).toBe('published');
  });

  it('게시 시각 전이면 scheduled, 원장님이 마감했거나 끝이 지나면 closed', () => {
    expect(windowStatus({ ...base, status: 'scheduled', publishAt: at('10:00') })).toBe(
      'scheduled',
    );
    expect(windowStatus({ ...base, status: 'scheduled', publishAt: at('08:00') })).toBe(
      'published',
    );
    expect(windowStatus({ ...base, status: 'closed' })).toBe('closed');
    expect(windowStatus({ ...base, now: at('18:00') })).toBe('closed');
  });

  it('게시 시각이 딱 지금이면 게시중이다', () => {
    expect(windowStatus({ ...base, status: 'scheduled', publishAt: BEFORE })).toBe('published');
  });

  it('서비스 중 하나라도 남은 시간에 들어가면 published(시간대 5시간에 5시간 반짜리 서비스가 섞여도)', () => {
    expect(
      windowStatus({
        ...base,
        menus: [
          { durationMinutes: 60, designerId: null },
          { durationMinutes: 330, designerId: null },
        ],
      }),
    ).toBe('published');
  });

  it('남은 시간에 들어가는 서비스가 하나도 없으면 full(목록에서 내린다)', () => {
    const occupied = [
      { start: at('13:00'), end: at('15:00'), designerId: null },
      { start: at('15:30'), end: at('18:00'), designerId: null },
    ];
    expect(windowStatus({ ...base, occupied })).toBe('full');
  });

  it('마지막 시작 시각까지 20분이 남지 않으면 full(#931)', () => {
    const menus = [{ durationMinutes: 60, designerId: null }];
    expect(windowStatus({ ...base, menus, now: at('16:39') })).toBe('published');
    expect(windowStatus({ ...base, menus, now: at('16:40') })).toBe('full');
  });

  it('서비스마다 그 디자이너의 차 있는 시간만 본다: 지수가 다 차도 민지 서비스가 들어가면 published(S-110 2-2)', () => {
    const menus = [
      { durationMinutes: 60, designerId: 'jisu' },
      { durationMinutes: 60, designerId: 'minji' },
    ];
    const jisuFull = [{ start: at('13:00'), end: at('18:00'), designerId: 'jisu' }];
    expect(windowStatus({ ...base, menus, occupied: jisuFull })).toBe('published');
    // 디자이너를 정하지 않은 매물이 다 차면 모든 디자이너가 막힌다
    const blankFull = [{ start: at('13:00'), end: at('18:00'), designerId: null }];
    expect(windowStatus({ ...base, menus, occupied: blankFull })).toBe('full');
    // 민지도 다 차면 full
    const bothFull = [...jisuFull, { start: at('13:00'), end: at('18:00'), designerId: 'minji' }];
    expect(windowStatus({ ...base, menus, occupied: bothFull })).toBe('full');
  });
});

describe('같은 묶음(S-110)', () => {
  it('디자이너가 같거나 둘 중 하나라도 비면 같은 묶음이다', () => {
    expect(sameDesignerGroup('jisu', 'jisu')).toBe(true);
    expect(sameDesignerGroup('jisu', null)).toBe(true);
    expect(sameDesignerGroup(null, 'minji')).toBe(true);
    expect(sameDesignerGroup(null, null)).toBe(true);
    expect(sameDesignerGroup('jisu', 'minji')).toBe(false);
  });

  it('busyFor는 그 디자이너의 서비스를 막는 시간만 남긴다(디자이너를 정하지 않은 서비스는 모든 시간)', () => {
    const jisu = { start: at('13:00'), end: at('14:00'), designerId: 'jisu' };
    const minji = { start: at('14:00'), end: at('15:00'), designerId: 'minji' };
    const blank = { start: at('15:00'), end: at('16:00'), designerId: null };
    expect(busyFor([jisu, minji, blank], 'jisu')).toEqual([jisu, blank]);
    expect(busyFor([jisu, minji, blank], null)).toEqual([jisu, minji, blank]);
  });
});

describe('menusMatchingFilters', () => {
  const menu = (serviceType: string, salePrice: number, discountRate: number, start: string) => ({
    serviceType,
    salePrice,
    discountRate,
    starts: [{ start: at(start), end: at(start) }],
  });
  const cut = menu('cut', 14_000, 30, '13:00');
  const perm = menu('perm', 56_000, 50, '18:00');

  it('필터가 없으면 모두, 있으면 서비스 중 맞는 것만 남긴다', () => {
    expect(menusMatchingFilters([cut, perm], EMPTY_FILTERS)).toEqual([cut, perm]);
    expect(menusMatchingFilters([cut, perm], { ...EMPTY_FILTERS, services: ['perm'] })).toEqual([
      perm,
    ]);
    expect(
      menusMatchingFilters([cut, perm], { ...EMPTY_FILTERS, price: { min: null, max: 30_000 } }),
    ).toEqual([cut]);
    expect(menusMatchingFilters([cut, perm], { ...EMPTY_FILTERS, minDiscount: 40 })).toEqual([
      perm,
    ]);
    expect(menusMatchingFilters([cut, perm], { ...EMPTY_FILTERS, times: ['evening'] })).toEqual([
      perm,
    ]);
  });

  it('가격은 적은 최저가·최고가와 같은 가격도 보인다(최고가 3만 원이면 3만 원 서비스도, C-206·#973)', () => {
    const at30k = menu('cut', 30_000, 30, '12:00');
    const price = (min: number | null, max: number | null) => ({
      ...EMPTY_FILTERS,
      price: { min, max },
    });
    expect(menusMatchingFilters([at30k], price(null, 30_000))).toEqual([at30k]);
    expect(menusMatchingFilters([at30k], price(30_000, null))).toEqual([at30k]);
    expect(menusMatchingFilters([at30k], price(30_000, 30_000))).toEqual([at30k]);
    expect(menusMatchingFilters([at30k], price(null, 29_999))).toEqual([]);
    expect(menusMatchingFilters([at30k], price(30_001, null))).toEqual([]);
  });

  it('시간대 구간 경계: 아래는 포함, 위는 빼고 계산한다(12시는 오전이 아니다)', () => {
    const at30k = menu('cut', 30_000, 30, '12:00');
    expect(menusMatchingFilters([at30k], { ...EMPTY_FILTERS, times: ['morning'] })).toEqual([]);
    expect(menusMatchingFilters([at30k], { ...EMPTY_FILTERS, times: ['afternoon'] })).toEqual([
      at30k,
    ]);
  });

  it('시작 가능 시각 중 하나라도 고른 시간에 들면 보이고, 시간 필터가 없으면 시작 시각과 상관없이 보인다', () => {
    const twoStarts = {
      ...menu('cut', 14_000, 30, '11:00'),
      starts: [
        { start: at('11:00'), end: at('12:00') },
        { start: at('13:00'), end: at('14:00') },
      ],
    };
    const noStarts = { ...menu('cut', 14_000, 30, '11:00'), starts: [] };
    expect(menusMatchingFilters([twoStarts], { ...EMPTY_FILTERS, times: ['afternoon'] })).toEqual([
      twoStarts,
    ]);
    expect(menusMatchingFilters([noStarts], EMPTY_FILTERS)).toEqual([noStarts]);
  });

  it('최소 할인율과 같은 할인율은 보인다', () => {
    expect(menusMatchingFilters([cut, perm], { ...EMPTY_FILTERS, minDiscount: 30 })).toEqual([
      cut,
      perm,
    ]);
  });
});
