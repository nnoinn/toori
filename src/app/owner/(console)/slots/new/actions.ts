'use server';

// 매물 등록 서버 함수 (O4·O5, S-201). 화면(slot-form.tsx)에서 부른다.
// ①②를 고르면 checkSlotDraft로 확인하고, ③까지 고르면 createSlot으로 저장한다.
// 운영자가 새 매물 게시를 멈춘 샵(#373 ④)이면 둘 다 PUBLISH_PAUSED로 막는다(#472). 수정·마감은 막지 않는다.
// 저장하면 조건 알림(C-604, 연결 26 #750)을 응답 뒤로 예약한다. 주간 권유로 올리는 매물도 이 함수로 저장한다

import { refresh } from 'next/cache';

import { getDb } from '@/db';
import { getRequestNow } from '@/lib/request-time';
import { fail, ok, type Result } from '@/lib/result';
import { queueConditionAlerts } from '@/server/notifications/condition-alerts';
import { recordShopActions } from '@/server/shop-actions';
import { assertShopCanPublish } from '@/server/shops';

import { ALREADY_POSTED } from '../already-posted';
import { isSlotPosted } from '../already-posted-store';
import { requireApprovedMember } from '../require-approved-member';
import { createSlotInDb, type SavedSlot } from '../slot-create-store';
import { validateSlotDraft } from '../slot-draft-store';

/** ①② 고른 메뉴·시작 시각이 올릴 수 있는 것인지 본다. 끝 시각(ISO)을 돌려준다. 이미 올라간 매물이면 ALREADY_POSTED(SLOT-21) */
export async function checkSlotDraft(
  shopId: string,
  input: unknown,
): Promise<Result<{ endAt: string }>> {
  const auth = await requireApprovedMember(shopId);
  if (!auth.ok) return auth;
  const publishable = await assertShopCanPublish(shopId);
  if (!publishable.ok) return publishable;

  const db = getDb();
  if (await isSlotPosted(db, auth.data, input)) {
    return fail(ALREADY_POSTED.code, ALREADY_POSTED.message);
  }
  const draft = await validateSlotDraft(db, auth.data, input, await getRequestNow());
  if (!draft.ok) return draft;
  return ok({ endAt: draft.data.end.toISOString() });
}

/**
 * ①②③ 고른 값으로 매물을 저장한다(O5). 할인가는 서버가 계산한다.
 * 화면에서 본 메뉴 값(input.seen)과 지금 메뉴가 다르면 저장하지 않고 무엇이 바뀌었는지 알린다(SLOT-20)
 * 같은 서비스·같은 시작 시각의 매물이 이미 있으면 ALREADY_POSTED로 답한다(답을 받지 못해 다시 누른 때, SLOT-21)
 * 저장하면 그 매물로 조건 알림을 예약한다(미리 올린 매물은 게시 시각 뒤 5분 작업이 보낸다)
 * 샵 작업 기록(slot.create)이 같이 남고, 기록을 남기지 못하면 매물도 올라가지 않는다(MEMBER-18)
 */
export async function createSlot(shopId: string, input: unknown): Promise<Result<SavedSlot>> {
  const auth = await requireApprovedMember(shopId);
  if (!auth.ok) return auth;
  const publishable = await assertShopCanPublish(shopId);
  if (!publishable.ok) return publishable;

  const now = await getRequestNow();
  const created = await getDb().transaction(async (tx) => {
    const result = await createSlotInDb(tx, auth.data, auth.data.userId, input, now);
    if (result.ok) {
      await recordShopActions(tx, auth.data, [
        { action: 'slot.create', targetId: result.data.slotId },
      ]);
    }
    return result;
  });
  if (!created.ok) return created;
  queueConditionAlerts({ slotIds: [created.data.slotId] });
  // 다음 매물을 올릴 때 방금 올린 시간이 겹침으로 보이게 화면 값을 다시 받는다
  refresh();
  return created;
}
