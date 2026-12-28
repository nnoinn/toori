// 관심 화면의 두 탭과 홈의 팔로우한 샵 상자가 보여 줄 것(C-211, C-213). 서버 화면이 처음 그릴 때와,
// 하트나 팔로우를 바꾼 뒤 그 부분만 다시 읽을 때(actions.ts reload…, SHOW-48)가 같이 쓴다. 서버에서만 부른다.
// 본인 고객 계정의 것만 읽는다(X-102). customerId는 requireCustomer()·ensureCustomerPage()에서 받은 값을 넘긴다

import 'server-only';

import { getDb } from '@/db';
import { getCustomerLocation } from '@/features/map/location';
import { selectFavoriteShops, selectFavoriteSlots } from '@/features/map/slot-list/queries';
import { groupByShopInOrder, type ShopGroup } from '@/features/map/slot-list/shop-groups';

import { favoriteSummaryText } from '../lobby-rules';
import { type FirstItems, INTEREST_PAGE_SIZE } from './more-items';
import { type InterestedItems, selectInterestedItems } from './slot-interest-store';
import { countFavoriteShops } from './store';

/** [매물 보기]: 관심 매물 */
export type InterestSlotsSource = InterestedItems & {
  /** 서버가 준 "지금"(ISO) */
  serverNow: string;
};

export async function readInterestSlots(
  customerId: string,
  now: Date,
): Promise<InterestSlotsSource> {
  const items = await selectInterestedItems(getDb(), { customerId, now });
  return { ...items, serverNow: now.toISOString() };
}

/** [샵 보기]: 지금 예약할 수 있는 매물이 있는 팔로우한 샵 */
export type InterestShopsSource = FirstItems<ShopGroup> & {
  /** 지금 매물이 없는 샵까지 센 팔로우한 샵 수 */
  shopCount: number;
};

export async function readInterestShops(
  customerId: string,
  now: Date,
): Promise<InterestShopsSource> {
  const db = getDb();
  const [location, shopCount, shops] = await Promise.all([
    getCustomerLocation(),
    countFavoriteShops(db, customerId),
    selectFavoriteShops(db, { customerId, now }),
  ]);
  const order = shops.map((shop) => shop.shopId);
  const items = await selectFavoriteSlots(db, {
    customerId,
    now,
    // 위치·동네를 골라 두었으면 거리도 같이 보여준다
    origin: location?.point ?? null,
    shopIds: order.slice(0, INTEREST_PAGE_SIZE),
  });
  return { shopCount, order, first: groupByShopInOrder(items), serverNow: now.toISOString() };
}

/** 홈의 팔로우한 샵 상자 문구. 예: "팔로우한 샵 2곳에 지금 매물 5개" */
export type FollowSummary = { text: string; serverNow: string };

export async function readFollowSummary(customerId: string, now: Date): Promise<FollowSummary> {
  const db = getDb();
  const [shopCount, shops] = await Promise.all([
    countFavoriteShops(db, customerId),
    selectFavoriteShops(db, { customerId, now }),
  ]);
  return { text: favoriteSummaryText(shopCount, shops), serverNow: now.toISOString() };
}
