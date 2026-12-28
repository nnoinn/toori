import { describe, expect, it } from 'vitest';

import { EMPTY_FILTERS, parseFilters } from '@/features/map/filters';
import { parseSort } from '@/features/map/slot-list/sort';
import type { ListItem } from '@/features/map/slot-list/types';

import { parseInterestTab } from './favorites/interest-tabs';
import {
  favoriteSummaryText,
  LIST_PATH,
  LOBBY_TILES,
  sortedListHref,
  withoutShown,
} from './lobby-rules';

// 고객 홈(로비) 바로가기와 팔로우한 샵 상자 문구 (11/15 회의 6번, 11/20 정찬형 A안, 바로가기 3칸은 C-213, 관심은 C-211)

/** 바로가기 주소를 매물 목록이 읽는 대로 읽는다 */
function readListHref(href: string) {
  const url = new URL(href, 'https://toori.test');
  const params = Object.fromEntries(url.searchParams.entries());
  return { path: url.pathname, filters: parseFilters(params), sort: parseSort(params.sort) };
}

const ALL_TILES = [...LOBBY_TILES.pc, ...LOBBY_TILES.phone];

function tile(key: string) {
  const found = ALL_TILES.find((t) => t.key === key);
  if (!found) throw new Error(`바로가기 ${key} 없음`);
  return found;
}

describe('바로가기 칸', () => {
  it('PC는 3칸(한 줄)이고 지도·미용실·네일·속눈썹 차례다 (C-213, 12/19 회의)', () => {
    expect(LOBBY_TILES.pc.map((t) => t.label)).toEqual(['지도', '미용실', '네일·속눈썹']);
  });

  it('폰은 3칸(한 줄)이고 미용실·네일·속눈썹·팔로우 차례다. 지도는 아래 메뉴에 있다 (C-213, 12/23 nnoinn)', () => {
    expect(LOBBY_TILES.phone.map((t) => t.label)).toEqual(['미용실', '네일·속눈썹', '팔로우']);
  });

  it('팔로우 바로가기는 팔로우한 샵의 매물을 모아 보는 [샵 보기]를 연다', () => {
    const url = new URL(tile('follow').href, 'https://toori.test');
    expect(url.pathname).toBe('/home/favorites');
    expect(parseInterestTab(url.searchParams.get('tab') ?? undefined)).toBe('shops');
  });

  it('매물 목록·관심·내 예약 바로가기는 없다(매물 칸의 [더 보기], 위 메뉴의 하트, 메뉴의 내 예약으로 간다, C-213)', () => {
    const labels = ALL_TILES.map((t) => t.label);
    const hrefs = ALL_TILES.map((t) => t.href);
    expect(labels).not.toContain('매물 목록');
    expect(labels).not.toContain('관심');
    expect(labels).not.toContain('내 예약');
    expect(hrefs).not.toContain(LIST_PATH);
    expect(hrefs).not.toContain('/home/favorites');
    expect(hrefs).not.toContain('/reservations');
  });

  it('할인율("N% 이상")·"곧 시작" 바로가기는 없다(아래 매물 칸의 [더 보기]로 간다, C-213)', () => {
    const keys: string[] = ALL_TILES.map((t) => t.key);
    expect(keys).not.toContain('discount');
    expect(keys).not.toContain('imminent');
  });

  it('지도 바로가기는 지도 화면으로 간다', () => {
    expect(tile('map').href).toBe('/home/map');
  });

  it('업종 바로가기를 매물 목록이 읽으면 그 업종만 고른 필터다(다른 필터·정렬은 기본)', () => {
    expect(readListHref(tile('hair').href)).toEqual({
      path: LIST_PATH,
      filters: { ...EMPTY_FILTERS, category: 'hair' },
      sort: 'near',
    });
    expect(readListHref(tile('nail_lash').href)).toEqual({
      path: LIST_PATH,
      filters: { ...EMPTY_FILTERS, category: 'nail_lash' },
      sort: 'near',
    });
  });
});

describe('매물 칸의 [더 보기] 주소', () => {
  it('그 정렬로 연 매물 목록이고, 기본 정렬(거리순)이면 정렬 값을 붙이지 않는다', () => {
    for (const sort of ['imminent', 'discount'] as const) {
      const href = sortedListHref(sort);
      expect(href.startsWith(`${LIST_PATH}?`)).toBe(true);
      expect(readListHref(href).sort).toBe(sort);
    }
    expect(sortedListHref('near')).toBe(LIST_PATH);
  });
});

describe('팔로우한 샵 상자 문구 (C-211)', () => {
  it('팔로우한 샵이 없으면 없다고 한다', () => {
    expect(favoriteSummaryText(0, [])).toBe('아직 팔로우한 샵이 없어요');
  });

  it('팔로우한 샵은 있는데 지금 매물이 없으면 팔로우한 샵 수와 함께 없다고 한다', () => {
    expect(favoriteSummaryText(3, [])).toBe('팔로우한 샵 3곳에 지금 올라온 매물이 없어요');
  });

  it('매물이 있으면 매물이 있는 샵 수(팔로우한 샵 수가 아니라)와 매물 수', () => {
    const shops = [
      { shopId: 'a', itemCount: 2 },
      { shopId: 'b', itemCount: 1 },
    ];
    expect(favoriteSummaryText(5, shops)).toBe('팔로우한 샵 2곳에 지금 매물 3개');
  });

  it('매물이 많아도 있는 만큼 센다(#1012 손-4, 예전에는 50개에서 멈췄다)', () => {
    const shops = Array.from({ length: 60 }, (_, index) => ({
      shopId: String(index),
      itemCount: 3,
    }));
    expect(favoriteSummaryText(80, shops)).toBe('팔로우한 샵 60곳에 지금 매물 180개');
  });
});

describe('많이 할인하는 매물 칸', () => {
  const slot = (id: string) => ({ kind: 'slot', shopId: 's', slotId: id }) as ListItem;
  const window = (id: string) => ({ kind: 'window', shopId: 's', windowId: id }) as ListItem;

  it('위 칸에 이미 나온 매물·시간대는 빼고, 받은 순서(할인율이 큰 순) 그대로 count개', () => {
    const discount = [slot('a'), window('w'), slot('b'), slot('c'), slot('d'), slot('e')];
    const imminent = [slot('a'), window('w'), slot('x')];
    expect(
      withoutShown(discount, imminent, 3).map((i) => (i.kind === 'slot' ? i.slotId : i.windowId)),
    ).toEqual(['b', 'c', 'd']);
  });

  it('같은 ID라도 매물과 시간대는 다른 줄로 본다', () => {
    expect(withoutShown([window('a')], [slot('a')], 3)).toHaveLength(1);
  });

  it('남는 매물이 없으면 빈 목록(칸을 그리지 않는다)', () => {
    expect(withoutShown([slot('a')], [slot('a')], 3)).toEqual([]);
  });
});
