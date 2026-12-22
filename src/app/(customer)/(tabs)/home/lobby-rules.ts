// 고객 홈(로비, /home)의 바로가기 칸과 매물 칸 규칙 (11/15 회의 6번·1번, 11/20 정찬형 A안, 바로가기 6칸은 C-213).
// 바로가기의 필터·정렬은 매물 목록 주소창 값(filters.ts·sort.ts)으로 만들어서, 목록이 같은 값으로 읽는다.
// 업종·할인율은 정책값에서 가져온다(화면에 숫자를 직접 쓰지 않는다)

import { applyFiltersToSearch, EMPTY_FILTERS, selectCategory } from '@/features/map/filters';
import { type ListItem, listItemKey } from '@/features/map/slot-list/types';
import { applySortToSearch, type SlotSort } from '@/features/map/slot-list/sort';
import { SHOP_CATEGORIES, type ShopCategory } from '@/server/policy';

export const LIST_PATH = '/home/list';

/** 매물 목록 주소. 주소창 값이 없으면 /home/list */
export function listHref(search: URLSearchParams): string {
  const query = search.toString();
  return query ? `${LIST_PATH}?${query}` : LIST_PATH;
}

/** 그 업종만 고른 매물 목록. 예: /home/list?category=hair */
export function categoryListHref(category: ShopCategory): string {
  return listHref(
    applyFiltersToSearch(new URLSearchParams(), selectCategory(EMPTY_FILTERS, category)),
  );
}

/** 그 정렬로 연 매물 목록. 기본 정렬(거리순)이면 /home/list */
export function sortedListHref(sort: SlotSort): string {
  return listHref(applySortToSearch(new URLSearchParams(), sort));
}

export type LobbyTileKey = 'list' | 'map' | 'favorites' | 'reservations' | ShopCategory;

/**
 * 바로가기 칸 6개(3칸 2줄, C-213 11/26). 윗줄은 화면 3개, 아랫줄은 업종 2개(그 업종만 고른 매물 목록)와 내 예약이다.
 * 예전 8칸에서 "N% 이상"·"곧 시작"을 빼고 내 예약만 오른쪽 아래로 옮겼다. 할인·임박은 아래 매물 칸의 [더 보기]로 간다.
 * 윗줄 세 번째는 '관심'이다(C-211, 예전 '찜한 샵')
 */
export const LOBBY_TILES: readonly { key: LobbyTileKey; label: string; href: string }[] = [
  { key: 'list', label: '매물 목록', href: LIST_PATH },
  { key: 'map', label: '지도', href: '/home/map' },
  // C-211: '찜한 샵'을 '관심'으로(팔로우한 샵·관심 매물을 모아 보는 곳)
  { key: 'favorites', label: '관심', href: '/home/favorites' },
  ...SHOP_CATEGORIES.map((category) => ({
    key: category.key,
    label: category.label,
    href: categoryListHref(category.key),
  })),
  { key: 'reservations', label: '내 예약', href: '/reservations' },
];

/** 매물 칸에 보여 줄 줄 수. 폰은 두 칸 모두 PHONE_ROW_COUNT줄까지 */
export const LOBBY_ROW_COUNT = { imminent: 5, discount: 3 } as const;
export const PHONE_ROW_COUNT = 3;

/**
 * 아래 칸(많이 할인하는 매물)에 보여 줄 줄. 위 칸(곧 시작하는 매물)에 이미 나온 매물·시간대는 빼고 앞에서부터 count개.
 * 같은 매물이 두 칸에 겹쳐 보이지 않게 한다(11/20 정찬형). 받은 순서(할인율이 큰 순)는 그대로다
 */
export function withoutShown(
  items: readonly ListItem[],
  shown: readonly ListItem[],
  count: number,
): ListItem[] {
  const shownKeys = new Set(shown.map(listItemKey));
  return items.filter((item) => !shownKeys.has(listItemKey(item))).slice(0, count);
}

/** 팔로우한 샵 상자 문구(C-211). 지금 예약할 수 있는 매물이 있는 팔로우한 샵 수와 매물 수(시간대는 1개로 센다) */
export function favoriteSummaryText(shopCount: number, items: readonly ListItem[]): string {
  if (shopCount === 0) return '아직 팔로우한 샵이 없어요';
  const withItems = new Set(items.map((item) => item.shopId)).size;
  if (withItems === 0) return `팔로우한 샵 ${shopCount}곳에 지금 올라온 매물이 없어요`;
  return `팔로우한 샵 ${withItems}곳에 지금 매물 ${items.length}개`;
}
