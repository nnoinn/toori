// 시간대 매물 고객 화면 값 만들기 (C-201·C-301 시간대, #308 ②). 계산만 한다(DB 없이 테스트한다).
// 읽기는 store.ts, 읽은 값을 이 계산에 넘겨 결과를 만드는 것은 queries.ts가 한다.

import type { HomeFilters } from '@/features/map/filters';
import { matchesSearchKeyword, type SearchKeyword } from '@/features/map/search';

import {
  type BusyRange,
  busyFor,
  menusMatchingFilters,
  type Range,
  startsInTimes,
  windowStarts,
} from './starts';
import type { SlotWindowMenu } from './types';

/** 시간대에 올린 서비스 한 줄(올릴 때 값, slot_window_menus). 메뉴를 나중에 고치거나 숨겨도 그대로다 */
export type WindowMenuRow = Omit<SlotWindowMenu, 'starts'>;

/** 서비스 하나: 화면에 줄 값과 계산용 시작 시각 */
export type WindowMenuView = { menu: SlotWindowMenu; startRanges: Range[] };

/**
 * 서비스마다 지금 시작할 수 있는 시각을 붙인다(받은 순서 그대로). 서비스마다 그 디자이너와 같은 묶음의 차 있는 시간만 뺀다(S-110 2-2).
 * 예: A 커트가 13~14시에 예약되면 A의 서비스만 13~14시를 고를 수 없고, B의 서비스는 그대로다. 디자이너를 정하지 않은 서비스는 모든 시간에 막힌다
 */
export function windowMenuViews(input: {
  window: Range;
  menus: readonly WindowMenuRow[];
  /** 그 샵의 이미 차 있는 시간(예약됨·결제 중인 매물, 원장님 사정으로 취소돼 막아 둔 시간)과 디자이너 */
  occupied: readonly BusyRange[];
  now: Date;
}): WindowMenuView[] {
  return input.menus.map((menu) => {
    const startRanges = windowStarts({
      window: input.window,
      durationMinutes: menu.durationMinutes,
      occupied: busyFor(input.occupied, menu.designerId),
      now: input.now,
    });
    return {
      menu: {
        ...menu,
        starts: startRanges.map((start) => ({
          startAt: start.start.toISOString(),
          endAt: start.end.toISOString(),
        })),
      },
      startRanges,
    };
  });
}

/** 목록 카드의 서비스 요약 */
export type WindowCardSummary = {
  menuCount: number;
  firstMenuName: string;
  /** 센 서비스의 디자이너 이름(S-110, #706). 손님 카드는 "지수 외 1명"으로 보여 준다 */
  designerNames: string[];
  maxDiscountRate: number;
  minSalePrice: number;
  /** 가장 빠른 시작. 시간 필터를 골랐으면 고른 시간 안에서 가장 빠른 시작(예: 오후를 고르면 12시 뒤, #1023 서-21) */
  earliestStart: Date;
};

/** 서비스들의 디자이너 이름: 서비스 순서대로, 같은 이름은 한 번, 이름이 빈 서비스는 뺀다. 모두 비면 빈 목록(S-110, #706) */
export function designerNamesOf(menus: readonly { designerName: string | null }[]): string[] {
  return [...new Set(menus.flatMap((menu) => (menu.designerName ? [menu.designerName] : [])))];
}

/**
 * 검색어(C-210, #628)에 맞는 서비스만. 지금 매물 목록과 같은 규칙(matchesSearchKeyword)으로 서비스마다 본다.
 * 샵 이름만으로 검색어가 모두 맞으면 그 시간대의 서비스를 모두 준다. 아니면 단어마다 샵 이름·서비스 이름·서비스 종류·
 * 디자이너 이름(S-110, #706) 중 한 곳에 들어 있는 서비스만 준다(예: "샘플 펌"은 샵 이름에 '샘플', 서비스에 '펌'.
 * "지수"는 디자이너 지수의 서비스만). 검색어가 없으면 그대로다. 맞는 서비스가 없으면 빈 목록
 */
export function viewsMatchingKeyword(
  views: readonly WindowMenuView[],
  shopName: string,
  keyword: SearchKeyword | null,
): WindowMenuView[] {
  if (!keyword) return [...views];
  // 샵 이름도 같이 보므로, 단어가 모두 샵 이름에 있으면 서비스가 모두 맞는다
  return views.filter((view) =>
    matchesSearchKeyword(keyword, {
      shopName,
      menuName: view.menu.name,
      serviceType: view.menu.serviceType,
      designerName: view.menu.designerName,
    }),
  );
}

/**
 * 목록 카드의 서비스 요약. 남은 시간에 들어가고 필터에 맞는 서비스만으로 센다(필터가 없으면 남은 서비스 전체).
 * 고른 조건과 다른 서비스·가격이 카드에 보이지 않게 한다(#370 리뷰). 맞는 서비스가 하나도 없으면 null(목록에서 뺀다)
 */
export function windowCardSummary(
  views: readonly WindowMenuView[],
  filters: Omit<HomeFilters, 'category'>,
): WindowCardSummary | null {
  const open = views.filter((view) => view.startRanges.length > 0);
  // 필터(시작 시각 구간)는 계산용 시작 시각(Range)으로 본다
  const matched = menusMatchingFilters(
    open.map((view) => ({ ...view.menu, starts: view.startRanges })),
    filters,
  );
  if (matched.length === 0) return null;
  return {
    menuCount: matched.length,
    firstMenuName: matched[0].name,
    designerNames: designerNamesOf(matched),
    maxDiscountRate: Math.max(...matched.map((menu) => menu.discountRate)),
    minSalePrice: Math.min(...matched.map((menu) => menu.salePrice)),
    // 맞는 서비스에는 고른 시간 안의 시작이 하나는 있다. 시작은 빠른 순서라 첫 번째가 가장 빠르다
    earliestStart: new Date(
      Math.min(
        ...matched.map((menu) => startsInTimes(menu.starts, filters.times)[0].start.getTime()),
      ),
    ),
  };
}
