// 매물 등록 저장 (DB, O5, S-201·S-203·S-209). 서버에서만 부른다. 권한·입점 승인은 부른 쪽이 먼저 확인한다.
// 트랜잭션 안에서 ①② 검증(validateSlotDraft)을 다시 하고 저장한다. 그사이 다른 요청이 같은 시간에 먼저 저장했으면
// DB 제약(slots_same_menu_start_unique)이 막으므로, 버튼을 두 번 눌러도 매물은 하나만 생긴다.

import 'server-only';

import { getDb } from '@/db';
import { slots } from '@/db/schema';
import { fail, ok, type Result } from '@/lib/result';
import { lockShopRow } from '@/server/slots/same-time';

import type { ShopScope } from '../shop-scope';
import { ALREADY_POSTED } from './already-posted';
import { isSlotPosted } from './already-posted-store';
import { validateSlotDraft } from './slot-draft-store';
import { parseSlotPricing, SLOT_PRICING_ERROR } from './slot-pricing';
import { isSameMenuStartError, overlapFailure, slotValuesFrom } from './slot-save';
import { type PublishPlan, publishPlan } from './slot-time';

type Db = Pick<ReturnType<typeof getDb>, 'transaction'>;

/** 저장한(등록·수정·재등록) 매물. 할인가는 서버가 계산한 값이라 완료 화면이 이 값을 보여준다 */
export type SavedSlot = {
  slotId: string;
  salePrice: number;
  /** 게시예정으로 저장했으면 고객에게 보이기 시작하는 게시 시각(ISO). 지금 게시중이면 null(S-205) */
  publishAt: string | null;
};

/** 저장한 게시 상태를 완료 화면 값으로. 게시예정일 때만 게시 시각을 알려 준다 */
export function scheduledPublishAt(plan: PublishPlan): string | null {
  return plan.status === 'scheduled' ? plan.publishAt.toISOString() : null;
}

const alreadyPosted = () => fail(ALREADY_POSTED.code, ALREADY_POSTED.message);

/** 재등록(O13, S-408)으로 만드는 매물이면 원래(취소된) 매물 */
export type CreateSlotOptions = { relistedFromSlotId?: string };

/**
 * ①②③ 고른 값으로 매물을 저장한다. 시작이 48시간보다 멀면 게시예정으로, 시작 48시간 전을 게시 시각으로
 * 저장하고, 그 안이면 지금 게시중으로 저장한다(publishPlan, S-205). 메뉴 값은 등록 당시 값을 복사한다(D12).
 * 같은 서비스·같은 시작 시각의 매물이 이미 있으면 다른 확인보다 먼저 ALREADY_POSTED로 답한다. 올라갔는데 답을 받지 못해
 * 다시 누른 것이라, 그사이 메뉴가 바뀌었거나 시작이 가까워졌어도 이미 올라갔다고 알린다(SLOT-21).
 * 취소 시간대 재등록(relist-store.ts)도 같은 확인을 거치도록 이 함수를 쓰고, 원래 매물을 relistedFromSlotId로 넘긴다.
 * 재등록은 다시 누르면 "이미 다시 올렸어요"가 따로 나오므로(relist.ts) ALREADY_POSTED로 답하지 않는다
 */
export async function createSlotInDb(
  db: Db,
  scope: ShopScope,
  createdBy: string,
  input: unknown,
  now: Date,
  { relistedFromSlotId }: CreateSlotOptions = {},
): Promise<Result<SavedSlot>> {
  const pricing = parseSlotPricing(input);
  if (!pricing) return fail('INVALID_DISCOUNT_RATE', SLOT_PRICING_ERROR);

  try {
    return await db.transaction(async (tx) => {
      // 같은 샵의 등록·홀딩·결제·[다시 열기]가 차례로 돌게 샵 줄을 먼저 잠근다(S-110, #615)
      await lockShopRow(tx, scope.shopId);
      const isPosted = async () => !relistedFromSlotId && (await isSlotPosted(tx, scope, input));
      if (await isPosted()) return alreadyPosted();
      const draft = await validateSlotDraft(tx, scope, input, now);
      if (!draft.ok) {
        // 거의 동시에 두 번 누르면, 위에서 본 뒤 겹침을 보기 전에 처음 누른 요청의 저장이 끝날 수 있다
        const posted = draft.error.code === 'SLOT_OVERLAP' && (await isPosted());
        return posted ? alreadyPosted() : draft;
      }
      const values = slotValuesFrom(draft.data, pricing);
      const plan = publishPlan(draft.data.start, now);
      const [row] = await tx
        .insert(slots)
        .values({ shopId: scope.shopId, ...values, ...plan, relistedFromSlotId, createdBy })
        .returning({ id: slots.id });
      return ok({
        slotId: row.id,
        salePrice: values.salePrice,
        publishAt: scheduledPublishAt(plan),
      });
    });
  } catch (error) {
    // 처음 누른 요청이 아직 저장하는 중에 다시 눌렀다. 그 저장이 끝난 뒤 DB가 막는다
    if (!relistedFromSlotId && isSameMenuStartError(error)) return alreadyPosted();
    return overlapFailure(error);
  }
}
