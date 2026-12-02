'use server';

// 부분 마감 서버 함수 (S-210, 연결 22 #707). 부분 마감 화면(partial-close-form.tsx)에서 부른다.
// - previewPartialClose: 고른 시간·디자이너로 무엇을 마감하고 막고 남길지 읽는다(DB는 바꾸지 않는다)
// - partialClose: PR 1에서는 가짜 결과다. 같은 미리보기를 다시 계산해 그 수를 돌려주고 DB는 바꾸지 않는다.
//   PR 2에서 한 트랜잭션으로 한 시술 매물 마감(other_channel)·시간대 마감(closeWindow)·시간대 일부 막기(0029)를 한다
// 둘 다 내 샵 원장님이고 입점 승인을 받았는지(requireApprovedOwner)부터 보고, 그다음 스위치가 꺼져 있으면 NOT_READY다
// (권한을 먼저 봐야 스위치와 상관없이 남의 샵 id는 늘 FORBIDDEN이다. owner-access.db.test.ts)

import { getDb } from '@/db';
import { getRequestNow } from '@/lib/request-time';
import { fail, ok, type Result } from '@/lib/result';

import { requireApprovedOwner } from '../require-approved-owner';
import {
  hasPartialCloseWork,
  PARTIAL_CLOSE_MESSAGES,
  type PartialClosePlan,
} from './partial-close';
import { previewPartialCloseInDb } from './partial-close-store';
import { isPartialCloseEnabled } from './partial-close-switch';

const NOT_READY = '부분 마감은 아직 준비 중이에요';

/** 마감 결과. 남긴 것은 화면에 안내한다 */
export type PartialCloseResult = {
  closedSlots: number;
  closedWindows: number;
  blockedWindows: number;
  keptReserved: PartialClosePlan['keptReserved'];
  keptHolding: PartialClosePlan['keptHolding'];
};

/** 미리보기. input: { ranges: [{ startAt, endAt }], designers } */
export async function previewPartialClose(
  shopId: string,
  input: unknown,
): Promise<Result<PartialClosePlan>> {
  const check = await requireApprovedOwner(shopId);
  if (!check.ok) return check;
  if (!isPartialCloseEnabled()) return fail('NOT_READY', NOT_READY);
  return previewPartialCloseInDb(getDb(), shopId, input, await getRequestNow());
}

/** 마감하기(PR 1은 가짜 결과). 마감·막을 것이 없으면 NOTHING_TO_CLOSE */
export async function partialClose(
  shopId: string,
  input: unknown,
): Promise<Result<PartialCloseResult>> {
  const check = await requireApprovedOwner(shopId);
  if (!check.ok) return check;
  if (!isPartialCloseEnabled()) return fail('NOT_READY', NOT_READY);
  const preview = await previewPartialCloseInDb(getDb(), shopId, input, await getRequestNow());
  if (!preview.ok) return preview;
  const plan = preview.data;
  if (!hasPartialCloseWork(plan)) {
    return fail('NOTHING_TO_CLOSE', PARTIAL_CLOSE_MESSAGES.NOTHING_TO_CLOSE);
  }
  return ok({
    closedSlots: plan.closeSlots.length,
    closedWindows: plan.closeWindows.length,
    blockedWindows: plan.blockWindows.length,
    keptReserved: plan.keptReserved,
    keptHolding: plan.keptHolding,
  });
}
