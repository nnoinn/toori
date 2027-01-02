'use server';

// 정가 부풀리기 의심 목록의 [확인함] (A-113). 운영자가 보고 문제없다고(또는 원장님에게 연락했다고) 남기는 표시다.
// 처리 기록만 남기고 매물·메뉴는 바꾸지 않는다. 그 뒤 의심되는 매물을 또 올리면 다시 확인할 것으로 나온다.

import { getDb } from '@/db';
import { ok, type Result } from '@/lib/result';
import { recordAdminAction } from '@/server/admin/action-store';
import { requireAdmin } from '@/server/auth';

import { toContactMemo } from './inactive-shops-rules';
import {
  MENU_TARGET_TYPE,
  PRICE_RAISE_CHECKED_ACTION,
  priceRaiseCheckSchema,
  priceRaiseFail,
} from './price-raises-rules';
import { selectPriceRaises } from './price-raises-store';

/** 이 메뉴의 의심 매물을 확인했다고 남긴다. input은 { menuId, seenAt, memo }이고 memo는 선택이다 */
export async function markPriceRaiseChecked(input: unknown): Promise<Result<null>> {
  const auth = await requireAdmin();
  if (!auth.ok) return auth;
  const parsed = priceRaiseCheckSchema.safeParse(input);
  if (!parsed.success) return priceRaiseFail('NOT_FOUND');
  const memo = toContactMemo(parsed.data.memo);
  if (!memo.ok) return priceRaiseFail('MEMO_TOO_LONG');

  const db = getDb();
  const { menuId, seenAt } = parsed.data;
  const { rows } = await selectPriceRaises(db, new Date(), { limit: 1, menuId });
  const current = rows[0];
  if (!current) return priceRaiseFail('NOT_FOUND');
  if (current.at.getTime() > new Date(seenAt).getTime()) return priceRaiseFail('CHANGED');
  if (!current.needsCheck) return priceRaiseFail('ALREADY_CHECKED');

  await recordAdminAction(db, {
    adminId: auth.data.userId,
    action: PRICE_RAISE_CHECKED_ACTION,
    targetType: MENU_TARGET_TYPE,
    targetId: menuId,
    memo: memo.memo,
  });
  return ok(null);
}
