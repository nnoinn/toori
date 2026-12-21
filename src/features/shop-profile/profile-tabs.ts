// 샵 프로필(C-309)의 탭 줄. 칸(DetailSection)의 id와 같은 id를 쓴다(shop-profile-view.tsx).

import type { DetailTab } from '@/features/slot-detail/detail-tabs';

/** 디자이너 칸(C-312). 보이는 디자이너가 있는 샵에만 지금 매물 다음에 둔다 */
export const SHOP_DESIGNERS_TAB: DetailTab = { id: 'shop-designers', label: '디자이너' };

const SLOTS_TAB: DetailTab = { id: 'shop-slots', label: '지금 매물' };
const REST_TABS: DetailTab[] = [
  { id: 'shop-menus', label: '메뉴' },
  { id: 'shop-about', label: '샵 정보' },
  { id: 'shop-location', label: '위치' },
];

// 탭 줄은 미리 만들어 둔 두 가지 중 하나를 돌려준다. DetailTabs는 받은 줄이 바뀌면 스크롤 따라가기를 새로 걸어서,
// 원장님 미리보기처럼 입력할 때마다 다시 그려도 같은 줄(같은 배열)을 받게 한다
const TABS_WITH_DESIGNERS: DetailTab[] = [SLOTS_TAB, SHOP_DESIGNERS_TAB, ...REST_TABS];
const TABS_WITHOUT_DESIGNERS: DetailTab[] = [SLOTS_TAB, ...REST_TABS];

/** 탭 줄: 지금 매물 · (디자이너) · 메뉴 · 샵 정보 · 위치. 디자이너를 두지 않은 샵은 디자이너 탭이 없다 */
export function shopProfileTabs(hasDesigners: boolean): DetailTab[] {
  return hasDesigners ? TABS_WITH_DESIGNERS : TABS_WITHOUT_DESIGNERS;
}
