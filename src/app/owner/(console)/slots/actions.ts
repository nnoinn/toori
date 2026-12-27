'use server';

// 매물 수정·마감·재등록 서버 함수 (O10 S-206, O13 S-408). 대시보드의 [마감], 수정 화면(slots/[slotId]/edit),
// 재등록 화면(slots/[slotId]/relist)에서 부른다.
// 수정은 등록(new/actions.ts)과 같은 순서다: ①② 고르면 checkSlotEdit로 확인, ③까지 고르면 updateSlot으로 저장.
// 저장하면 누가 했는지 샵 작업 기록을 같은 트랜잭션에 남긴다(MEMBER-18). 기록을 남기지 못하면 저장도 되돌아간다.
// 운영자가 새 매물 게시를 멈춘 샵(#373 ④)은 재등록만 막는다(#472). 이미 올린 매물의 수정·마감은 그대로 할 수 있다(11/15 nnoinn 결정 3).

import { refresh } from 'next/cache';
import { redirect } from 'next/navigation';

import { getDb } from '@/db';
import { getRequestNow } from '@/lib/request-time';
import { ok, type Result } from '@/lib/result';
import { queueConditionAlerts } from '@/server/notifications/condition-alerts';
import { recordShopActions } from '@/server/shop-actions';
import { assertShopCanPublish } from '@/server/shops';

import { relistSlotInDb } from './relist-store';
import { requireApprovedMember } from './require-approved-member';
import type { SavedSlot } from './slot-create-store';
import { validateSlotDraft } from './slot-draft-store';
import { editStartWindow } from './slot-edit';
import { checkEditable, closeSlotInDb, updateSlotInDb } from './slot-edit-store';

/** 판매 전 매물을 마감한다. 사유: other_channel(다른 곳 예약) / mistake(잘못 올림) / other(기타) */
export async function closeSlot(
  shopId: string,
  slotId: string,
  reason: unknown,
): Promise<Result<null>> {
  const auth = await requireApprovedMember(shopId);
  if (!auth.ok) return auth;

  const now = await getRequestNow();
  const closed = await getDb().transaction(async (tx) => {
    const result = await closeSlotInDb(tx, auth.data, slotId, reason, now);
    if (result.ok) {
      await recordShopActions(tx, auth.data, [
        { action: 'slot.close', targetId: slotId, detail: { reason: result.data.reason } },
      ]);
    }
    return result;
  });
  if (!closed.ok) return closed;
  // 대시보드 목록에 마감 상태가 바로 보이게 화면 값을 다시 받는다
  refresh();
  return ok(null);
}

/**
 * 수정 ①② 고른 메뉴·시작 시각이 올릴 수 있는 것인지 본다. 고치는 매물 자신과는 겹쳐도 된다.
 * 게시중 매물은 48시간 안, 게시예정 매물은 14일 안의 시각만 받는다(editStartWindow)
 */
export async function checkSlotEdit(
  shopId: string,
  slotId: string,
  input: unknown,
): Promise<Result<{ endAt: string }>> {
  const auth = await requireApprovedMember(shopId);
  if (!auth.ok) return auth;

  const db = getDb();
  const now = await getRequestNow();
  const editable = await checkEditable(db, auth.data, slotId, now);
  if (!editable.ok) return editable;
  const draft = await validateSlotDraft(db, auth.data, input, now, {
    excludeSlotId: slotId,
    window: editStartWindow(editable.data, now),
  });
  if (!draft.ok) return draft;
  return ok({ endAt: draft.data.end.toISOString() });
}

/**
 * ①②③ 고른 값으로 판매 전 매물을 고친다. 할인가는 서버가 다시 계산한다. 같은 값으로 저장했으면 작업 기록은 남기지 않는다.
 * 화면을 연 때의 값(opened)을 같이 받아서, 그사이 다른 사람이 고쳤으면 저장하지 않는다(SLOT-19).
 * 화면에서 본 메뉴 값(seen)도 같이 받아서, 메뉴의 정가·옵션 등이 바뀌었으면 저장하지 않고 알린다(SLOT-20)
 */
export async function updateSlot(
  shopId: string,
  slotId: string,
  input: unknown,
): Promise<Result<SavedSlot>> {
  const auth = await requireApprovedMember(shopId);
  if (!auth.ok) return auth;

  const now = await getRequestNow();
  const updated = await getDb().transaction(async (tx) => {
    const result = await updateSlotInDb(tx, auth.data, slotId, input, now);
    if (result.ok && result.data.changed.length > 0) {
      await recordShopActions(tx, auth.data, [
        { action: 'slot.update', targetId: slotId, detail: { changed: result.data.changed } },
      ]);
    }
    return result;
  });
  if (!updated.ok) return updated;
  refresh();
  const { salePrice, publishAt } = updated.data;
  return ok({ slotId: updated.data.slotId, salePrice, publishAt });
}

/**
 * 취소된 매물을 같은 조건(메뉴·시간·할인율·신규 고객 전용)의 새 매물로 바로 게시한다(O13). 원래 매물은 '취소'로 남긴다.
 * 성공하면 새 매물로 조건 알림(C-604, #750)을 예약하고 대시보드로 보낸다. 새 매물(게시중)과 원래 매물의 "재등록함"이 보인다.
 * 막히면 이유를 돌려준다. 화면에서 본 메뉴 값(seen, SeenMenu)과 지금 메뉴가 다르면 올리지 않고 무엇이 바뀌었는지 알린다(SLOT-20)
 */
export async function relistSlot(
  shopId: string,
  slotId: string,
  seen?: unknown,
): Promise<Result<SavedSlot>> {
  const auth = await requireApprovedMember(shopId);
  if (!auth.ok) return auth;
  // 재등록도 새 매물을 올리는 것이라 게시를 멈춘 샵이면 막는다
  const publishable = await assertShopCanPublish(shopId);
  if (!publishable.ok) return publishable;

  const now = await getRequestNow();
  const relisted = await getDb().transaction(async (tx) => {
    const result = await relistSlotInDb(tx, auth.data, auth.data.userId, slotId, now, seen);
    if (result.ok) {
      await recordShopActions(tx, auth.data, [
        {
          action: 'slot.create',
          targetId: result.data.slotId,
          detail: { relistedFromSlotId: slotId },
        },
      ]);
    }
    return result;
  });
  if (!relisted.ok) return relisted;
  // redirect는 던져서 끝내므로 그 전에 예약한다. 저장 함수(relist-store.ts)는 DB 테스트가 요청 밖에서 불러서 여기서 부른다
  queueConditionAlerts({ slotIds: [relisted.data.slotId] });
  // 서버 함수의 redirect는 대시보드를 새로 받아 와서 이동한다
  redirect('/owner');
}
