'use server';

// 원장님 시간대 매물 화면에서만 쓰는 서버 함수. 저장·마감은 공통 서버 함수(server/slot-windows/actions.ts)가 맡는다.
// - createWindows: 시간대 등록(window-form.tsx)의 [등록하기]. 화면을 연 사이 메뉴가 바뀌었는지 본 뒤 공통 createSlotWindows로 저장한다(SLOT-20)
// - updateWindowRates: 대시보드 시간대 줄의 [수정] 창(dashboard/edit-window-dialog.tsx)의 할인율 수정(11/16 정민석)

import { refresh } from 'next/cache';

import { getDb } from '@/db';
import { getRequestNow } from '@/lib/request-time';
import { fail, ok, type Result } from '@/lib/result';
import { recordShopActions } from '@/server/shop-actions';
import { createSlotWindows } from '@/server/slot-windows/actions';
import type { SlotWindowResult } from '@/server/slot-windows/errors';
import type { CreatedSlotWindow, CreateSlotWindowsInput } from '@/server/slot-windows/types';

import { ALREADY_POSTED } from '../already-posted';
import { areWindowsPosted } from '../already-posted-store';
import { requireApprovedMember } from '../require-approved-member';
import { MENU_CHANGED, type SeenMenu } from '../seen-menu';
import { windowMenusChanged } from './window-menus-store';
import { updateWindowRatesInDb } from './window-rates-store';

/**
 * 시간대를 등록한다. 화면에서 본 서비스 값(seen)과 지금 메뉴가 다르면 저장하지 않고 무엇이 바뀌었는지 알린다(SLOT-20).
 * 같은 시간·같은 서비스의 시간대가 이미 있으면 다른 확인보다 먼저 ALREADY_POSTED로 답한다(답을 받지 못해 다시 누른 때, SLOT-21)
 */
export async function createWindows(
  shopId: string,
  input: CreateSlotWindowsInput,
  seen: SeenMenu[],
): Promise<SlotWindowResult<{ windows: CreatedSlotWindow[] }>> {
  const auth = await requireApprovedMember(shopId);
  if (!auth.ok) return auth;

  const db = getDb();
  const alreadyPosted = fail(ALREADY_POSTED.code, ALREADY_POSTED.message);
  if (await areWindowsPosted(db, auth.data, input)) return alreadyPosted;
  const changed = await windowMenusChanged(db, auth.data, input, seen);
  if (changed) return fail(MENU_CHANGED, changed);

  const created = await createSlotWindows(shopId, input);
  // 처음 누른 요청이 아직 저장하는 중에 다시 눌렀으면, 그 저장이 끝난 뒤 겹친다고 막힌다
  const overlapped = !created.ok && created.error.code === 'WINDOW_OVERLAP';
  return overlapped && (await areWindowsPosted(db, auth.data, input)) ? alreadyPosted : created;
}

/**
 * 시간대 서비스마다 할인율을 바꾼다. 할인가는 서버가 다시 계산한다. input: { windowId, rates: [{ menuId, discountRate }] }(바꿀 서비스만).
 * 바뀐 서비스가 있으면 샵 작업 기록(window.update)이 같이 남는다(MEMBER-18)
 */
export async function updateWindowRates(
  shopId: string,
  input: unknown,
): Promise<Result<{ changed: number }>> {
  const auth = await requireApprovedMember(shopId);
  if (!auth.ok) return auth;

  const now = await getRequestNow();
  const updated = await getDb().transaction(async (tx) => {
    const result = await updateWindowRatesInDb(tx, auth.data, input, now);
    if (result.ok && result.data.changedMenuIds.length > 0) {
      const { windowId, changedMenuIds } = result.data;
      await recordShopActions(tx, auth.data, [
        { action: 'window.update', targetId: windowId, detail: { menuIds: changedMenuIds } },
      ]);
    }
    return result;
  });
  if (!updated.ok) return updated;
  // 대시보드 줄의 할인율이 바로 보이게 화면 값을 다시 받는다
  refresh();
  return ok({ changed: updated.data.changedMenuIds.length });
}
