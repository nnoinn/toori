'use server';

// 샵 프로필 '지금 매물'의 [더 보기]가 부르는 서버 함수(C-309, #1012 손-2). 첫 쪽은 page.tsx가 같은 조회로 싣는다.
// 화면이 넘기는 값(샵·디자이너·커서)은 여기서 다시 확인하고, 고객 계정은 서버가 쿠키로 정한다.

import { z } from 'zod';

import { getDb } from '@/db';
import { decodeCursor } from '@/features/map/slot-list/cursor';
import type { SlotListPage } from '@/features/map/slot-list/types';
import { getRequestNow } from '@/lib/request-time';
import { fail, ok, type Result } from '@/lib/result';
import { getCurrentAccount } from '@/server/auth';

import { selectPublicShopProfile, selectShopSlots, SHOP_SLOT_SORT } from './queries';
import { pickDesignerFilter } from './shop-format';

const LOAD_FAILED = '매물을 불러오지 못했어요. 잠시 후 다시 시도해 주세요';

const inputSchema = z.object({
  shopId: z.uuid(),
  /** '지금 매물'을 거른 디자이너. null이면 [전체] */
  designerId: z.uuid().nullable(),
  cursor: z.string().max(512),
});

/** 다음 20개. 누구나 부른다(비로그인 포함). 그사이 보이지 않게 된 샵이나 숨긴 디자이너면 더 볼 매물이 없다 */
export async function loadShopSlots(
  input: unknown,
): Promise<Result<SlotListPage & { serverNow: string }>> {
  const parsed = inputSchema.safeParse(input);
  const cursor = parsed.success ? decodeCursor(parsed.data.cursor, SHOP_SLOT_SORT) : null;
  // 읽을 수 없는 커서로 부르면 첫 쪽이 다시 오므로 받지 않는다
  if (!parsed.success || !cursor) return fail('INVALID_INPUT', LOAD_FAILED);
  const { shopId, designerId } = parsed.data;
  try {
    const db = getDb();
    const [account, now, profile] = await Promise.all([
      getCurrentAccount(),
      getRequestNow(),
      selectPublicShopProfile(db, { shopId }),
    ]);
    const serverNow = now.toISOString();
    if (!profile || (designerId && !pickDesignerFilter(profile.designers ?? [], designerId))) {
      return ok({ items: [], nextCursor: null, serverNow });
    }
    // 고객 모드로 로그인한 고객만. 원장님 모드로 둘러보면 비로그인처럼(page.tsx와 같다)
    const customerId = account?.mode === 'customer' ? account.customerId : null;
    const page = await selectShopSlots(db, { profile, customerId, now, designerId, cursor });
    return ok({ ...page, serverNow });
  } catch (error) {
    console.error('[loadShopSlots]', error);
    return fail('LOAD_FAILED', LOAD_FAILED);
  }
}
