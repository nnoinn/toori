'use server';

// 샵 팔로우 (#215 2장, C-209, C-211에서 '찜'을 '팔로우'로, 12/19 회의 #932). 매물 상세·샵 프로필의 [팔로우]에서 부른다.
// 관심 매물(C-211) 켜고 끄기와 관심 화면의 [더 보기]도 여기 있다.
// 본인 고객 계정의 팔로우만 바꾼다(X-102). 저장하는 곳(favorites 표)과 함수 이름은 그대로다.
// 저장하면서 화면을 새로 읽지 않는다(refresh 없음). 새로 읽으면 뒤로 갔을 때 목록이 맨 위로 간다. 화면은 savedAt을 보고 맞춘다(use-saved-marks.ts, SHOW-48)

import { z } from 'zod';

import { getDb } from '@/db';
import { getCustomerLocation } from '@/features/map/location';
import { selectFavoriteSlots } from '@/features/map/slot-list/queries';
import { groupByShopInOrder, type ShopGroup } from '@/features/map/slot-list/shop-groups';
import type { ListItem } from '@/features/map/slot-list/types';
import { getRequestNow } from '@/lib/request-time';
import { fail, ok, type Result } from '@/lib/result';
import { requireCustomer } from '@/server/auth';

import {
  addSlotInterest,
  addWindowInterest,
  removeSlotInterest,
  removeWindowInterest,
  selectInterestIds,
  selectInterestItems,
} from './slot-interest-store';
import { FOLLOW_SAVE_FAILED } from './follow-rules';
import {
  type FollowSummary,
  type InterestShopsSource,
  type InterestSlotsSource,
  readFollowSummary,
  readInterestShops,
  readInterestSlots,
} from './interest-sources';
import { INTEREST_PAGE_SIZE } from './more-items';
import { addFavorite, removeFavorite } from './store';

/** 저장을 마친 시각(ISO). 저장하는 사이에 그린 화면도 옛 값으로 보도록 저장이 끝난 뒤에 잰다 */
type Saved = { savedAt: string };
const savedNow = (): Saved => ({ savedAt: new Date().toISOString() });

const favoriteInputSchema = z.object({ shopId: z.uuid(), favorite: z.boolean() });

/** 샵을 팔로우하거나(favorite: true) 끊는다. 여러 번 눌러도 결과는 같다 */
export async function setFavorite(input: unknown): Promise<Result<{ favorite: boolean } & Saved>> {
  const auth = await requireCustomer();
  if (!auth.ok) return auth;
  const parsed = favoriteInputSchema.safeParse(input);
  if (!parsed.success) return fail('INVALID_INPUT', '팔로우할 샵을 찾지 못했어요');
  const { shopId, favorite } = parsed.data;
  try {
    if (favorite) {
      const added = await addFavorite(getDb(), auth.data.customerId, shopId);
      if (!added) return fail('SHOP_NOT_FOUND', '지금은 팔로우할 수 없는 샵이에요');
    } else {
      await removeFavorite(getDb(), auth.data.customerId, shopId);
    }
  } catch (error) {
    console.error('[setFavorite] 저장 실패:', error instanceof Error ? error.name : 'unknown');
    return fail('SAVE_FAILED', FOLLOW_SAVE_FAILED);
  }
  return ok({ favorite, ...savedNow() });
}

/**
 * 내가 관심 표시한 매물·시간대 id(카드 하트, C-211). 메뉴가 있는 고객 화면에 들어올 때 한 번 부른다.
 * 로그인하지 않았거나 원장님 모드거나 고객 계정이 없으면 빈 목록이다(하트는 비어 보이고, 누르면 로그인으로 간다).
 * 본인 고객 계정의 관심만 읽는다(X-102). 입력은 받지 않는다
 */
export async function loadInterestIds(): Promise<
  Result<{ slotIds: string[]; windowIds: string[] }>
> {
  const auth = await requireCustomer();
  if (!auth.ok) return ok({ slotIds: [], windowIds: [] });
  try {
    return ok(await selectInterestIds(getDb(), auth.data.customerId));
  } catch (error) {
    console.error('[loadInterestIds] 조회 실패:', error instanceof Error ? error.name : 'unknown');
    return fail('LOAD_FAILED', '관심 매물을 불러오지 못했어요');
  }
}

const slotInterestInputSchema = z.object({ slotId: z.uuid(), interested: z.boolean() });

/**
 * 관심 매물(C-211) 켜고 끄기. 매물 상세의 [관심 매물]에서 부른다. 여러 번 눌러도 결과는 같다.
 * 본인 고객 계정의 관심만 바꾼다(X-102). 관심 표시할 수 없는 매물(승인 안 된 샵, 게시 전 등)이면 SLOT_NOT_FOUND
 */
export async function setSlotInterest(
  input: unknown,
): Promise<Result<{ interested: boolean } & Saved>> {
  const auth = await requireCustomer();
  if (!auth.ok) return auth;
  const parsed = slotInterestInputSchema.safeParse(input);
  if (!parsed.success) return fail('INVALID_INPUT', '관심 매물로 둘 매물을 찾지 못했어요');
  const { slotId, interested } = parsed.data;
  try {
    if (interested) {
      const added = await addSlotInterest(getDb(), auth.data.customerId, slotId);
      if (!added) return fail('SLOT_NOT_FOUND', '지금은 관심 매물로 둘 수 없는 매물이에요');
    } else {
      await removeSlotInterest(getDb(), auth.data.customerId, slotId);
    }
  } catch (error) {
    console.error('[setSlotInterest] 저장 실패:', error instanceof Error ? error.name : 'unknown');
    return fail('SAVE_FAILED', '관심 매물을 저장하지 못했어요. 잠시 후 다시 시도해 주세요');
  }
  return ok({ interested, ...savedNow() });
}

const windowInterestInputSchema = z.object({ windowId: z.uuid(), interested: z.boolean() });

/**
 * 시간대 매물 관심(C-211) 켜고 끄기. 시간대 상세의 [관심 매물]과 시간대 카드 하트에서 부른다. 여러 번 눌러도 결과는 같다.
 * 본인 고객 계정의 관심만 바꾼다(X-102). 관심 표시할 수 없는 시간대(승인 안 된 샵, 게시 전 등)이면 WINDOW_NOT_FOUND
 */
export async function setWindowInterest(
  input: unknown,
): Promise<Result<{ interested: boolean } & Saved>> {
  const auth = await requireCustomer();
  if (!auth.ok) return auth;
  const parsed = windowInterestInputSchema.safeParse(input);
  if (!parsed.success) return fail('INVALID_INPUT', '관심 매물로 둘 시간대를 찾지 못했어요');
  const { windowId, interested } = parsed.data;
  try {
    if (interested) {
      const added = await addWindowInterest(getDb(), auth.data.customerId, windowId);
      if (!added) return fail('WINDOW_NOT_FOUND', '지금은 관심 매물로 둘 수 없는 시간대예요');
    } else {
      await removeWindowInterest(getDb(), auth.data.customerId, windowId);
    }
  } catch (error) {
    console.error(
      '[setWindowInterest] 저장 실패:',
      error instanceof Error ? error.name : 'unknown',
    );
    return fail('SAVE_FAILED', '관심 매물을 저장하지 못했어요. 잠시 후 다시 시도해 주세요');
  }
  return ok({ interested, ...savedNow() });
}

const MORE_FAILED = '더 불러오지 못했어요. 다시 눌러 주세요';

const closedInterestsInputSchema = z
  .object({ slotIds: z.array(z.uuid()), windowIds: z.array(z.uuid()) })
  .refine(({ slotIds, windowIds }) => slotIds.length + windowIds.length <= INTEREST_PAGE_SIZE);

/**
 * 관심 화면 [매물 보기]의 마감된 매물 [더 보기](C-211, #1012 손-4). 물은 매물·시간대 가운데 내가 관심 표시한 것만 돌려준다(X-102).
 * 그사이 볼 수 없게 된 것은 빠진다
 */
export async function loadClosedInterests(input: unknown): Promise<Result<ListItem[]>> {
  const auth = await requireCustomer();
  if (!auth.ok) return auth;
  const parsed = closedInterestsInputSchema.safeParse(input);
  if (!parsed.success) return fail('INVALID_INPUT', MORE_FAILED);
  try {
    const query = { customerId: auth.data.customerId, now: await getRequestNow() };
    return ok(await selectInterestItems(getDb(), query, parsed.data));
  } catch (error) {
    console.error(
      '[loadClosedInterests] 조회 실패:',
      error instanceof Error ? error.name : 'unknown',
    );
    return fail('LOAD_FAILED', MORE_FAILED);
  }
}

const interestShopsInputSchema = z.object({
  shopIds: z.array(z.uuid()).max(INTEREST_PAGE_SIZE),
});

/**
 * 관심 화면 [샵 보기]의 [더 보기](C-211, #1012 손-4). 물은 샵 가운데 내가 팔로우한 샵의 지금 예약할 수 있는 매물만 샵마다 묶어 돌려준다(X-102).
 * 그사이 매물이 없어진 샵은 빠진다
 */
export async function loadInterestShops(input: unknown): Promise<Result<ShopGroup[]>> {
  const auth = await requireCustomer();
  if (!auth.ok) return auth;
  const parsed = interestShopsInputSchema.safeParse(input);
  if (!parsed.success) return fail('INVALID_INPUT', MORE_FAILED);
  try {
    const [location, now] = await Promise.all([getCustomerLocation(), getRequestNow()]);
    const items = await selectFavoriteSlots(getDb(), {
      customerId: auth.data.customerId,
      now,
      origin: location?.point ?? null,
      shopIds: parsed.data.shopIds,
    });
    return ok(groupByShopInOrder(items));
  } catch (error) {
    console.error(
      '[loadInterestShops] 조회 실패:',
      error instanceof Error ? error.name : 'unknown',
    );
    return fail('LOAD_FAILED', MORE_FAILED);
  }
}

/** 하트나 팔로우를 바꾼 뒤 그 부분만 다시 읽기(useFreshSource). 내 고객 계정의 것만 읽고 입력은 받지 않는다(X-102) */
async function reload<T>(
  name: string,
  read: (customerId: string, now: Date) => Promise<T>,
): Promise<Result<T>> {
  const auth = await requireCustomer();
  if (!auth.ok) return auth;
  try {
    return ok(await read(auth.data.customerId, await getRequestNow()));
  } catch (error) {
    console.error(`[${name}] 조회 실패:`, error instanceof Error ? error.name : 'unknown');
    return fail('LOAD_FAILED', '다시 불러오지 못했어요');
  }
}

/** 관심 화면 [매물 보기] */
export async function reloadInterestSlots(): Promise<Result<InterestSlotsSource>> {
  return reload('reloadInterestSlots', readInterestSlots);
}

/** 관심 화면 [샵 보기] */
export async function reloadInterestShops(): Promise<Result<InterestShopsSource>> {
  return reload('reloadInterestShops', readInterestShops);
}

/** 홈의 팔로우한 샵 상자 */
export async function reloadFollowSummary(): Promise<Result<FollowSummary>> {
  return reload('reloadFollowSummary', readFollowSummary);
}
