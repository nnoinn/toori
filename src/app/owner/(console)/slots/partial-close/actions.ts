'use server';

// 부분 마감 서버 함수 (S-210, 연결 22 #707). 부분 마감 화면(partial-close-form.tsx)에서 부른다.
// - previewPartialClose: 고른 시간·디자이너로 무엇을 마감하고 막고 남길지 읽는다(DB는 바꾸지 않는다)
// - partialClose: 한 트랜잭션으로 한 시술 매물 마감(다른 곳 예약)·시간대 마감(closeWindow)·시간대 일부 막기(slot_window_blocks)를 한다
// 둘 다 내 샵 원장님이고 입점 승인을 받았는지(requireApprovedMember)부터 본다(남의 샵 id는 FORBIDDEN, owner-access.db.test.ts)

import { refresh } from 'next/cache';

import { getDb } from '@/db';
import { getRequestNow } from '@/lib/request-time';
import { type Result } from '@/lib/result';

import { recordShopActions } from '@/server/shop-actions';

import { requireApprovedMember } from '../require-approved-member';
import { type PartialClosePlan } from './partial-close';
import {
  partialCloseInDb,
  type PartialCloseSaved,
  previewPartialCloseInDb,
} from './partial-close-store';

/** 마감 결과. 남긴 것은 화면에 안내한다 */
export type PartialCloseResult = PartialCloseSaved;

/** 미리보기. input: { ranges: [{ startAt, endAt }], designers: 디자이너 id(빈 목록이면 전체) } */
export async function previewPartialClose(
  shopId: string,
  input: unknown,
): Promise<Result<PartialClosePlan>> {
  const auth = await requireApprovedMember(shopId);
  if (!auth.ok) return auth;
  return previewPartialCloseInDb(getDb(), auth.data, input, await getRequestNow());
}

/**
 * 마감하기. 마감·막을 것이 없으면 NOTHING_TO_CLOSE.
 * 여러 매물·시간대를 한 번에 막아도 샵 작업 기록은 한 줄(shop.partial_close)이고, 개수만 남긴다(MEMBER-18)
 */
export async function partialClose(
  shopId: string,
  input: unknown,
): Promise<Result<PartialCloseResult>> {
  const auth = await requireApprovedMember(shopId);
  if (!auth.ok) return auth;
  const now = await getRequestNow();
  const saved = await getDb().transaction(async (tx) => {
    const result = await partialCloseInDb(tx, auth.data, auth.data.userId, input, now);
    if (result.ok) {
      const { closedSlots, closedWindows, blockedWindows } = result.data;
      await recordShopActions(tx, auth.data, [
        {
          action: 'shop.partial_close',
          targetId: shopId,
          detail: {
            closedSlotCount: closedSlots,
            closedWindowCount: closedSlots + closedWindows,
            blockedWindowCount: blockedWindows,
          },
        },
      ]);
    }
    return result;
  });
  // 대시보드 목록에 마감 상태가 바로 보이게 화면 값을 다시 받는다
  if (saved.ok) refresh();
  return saved;
}
