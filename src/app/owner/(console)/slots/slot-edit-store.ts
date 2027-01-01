// 매물 수정·마감 저장 (DB, O10, S-206·S-209). 서버에서만 부른다. 권한·입점 승인은 부른 쪽이 먼저 확인한다.
// 저장 문장에 "그 샵 매물이고, 지금 판매 전이고, 홀딩 중이 아님" 조건을 같이 넣는다(#57).
// 원장님이 저장하는 순간 고객이 예약하기를 눌러도 DB에서 한쪽만 된다. 막히면 매물을 다시 읽어 이유를 알려준다.

import 'server-only';

import { and, eq, not, or, type SQL } from 'drizzle-orm';
import { z } from 'zod';

import { getDb } from '@/db';
import { slots, type SlotStatus } from '@/db/schema';
import type { SlotCloseReason } from '@/db/schema/slots';
import { slotIsOnHold, slotStatusIs } from '@/features/slot-status/slot-status-sql';
import { fail, ok, type Result } from '@/lib/result';
import { ownDesignerCondition } from '@/server/auth';
import type { DiscountRate } from '@/server/policy';

import type { ShopScope } from '../shop-scope';
import { type SlotChange, slotChanges } from './slot-changes';
import { type SavedSlot, scheduledPublishAt } from './slot-create-store';
import { validateSlotDraft } from './slot-draft-store';
import {
  editStartWindow,
  SLOT_CLOSE_REASON_OPTIONS,
  SLOT_EDIT_MESSAGES,
  slotEditedByOther,
  slotEditProblem,
} from './slot-edit';
import { parseSlotPricing, SLOT_PRICING_ERROR } from './slot-pricing';
import { overlapFailure, slotValuesFrom } from './slot-save';
import { publishPlan } from './slot-time';

type Db = ReturnType<typeof getDb>;

/** 수정 화면과 이유 확인에 쓰는 매물 값 */
export type SlotForEdit = {
  id: string;
  menuId: string;
  menuName: string;
  status: SlotStatus;
  startAt: Date;
  endAt: Date;
  publishAt: Date;
  discountRate: DiscountRate;
  newCustomerOnly: boolean;
  holdCustomerId: string | null;
  holdExpiresAt: Date | null;
  closeReason: SlotCloseReason | null;
};

const slotIdSchema = z.uuid();
const closeReasonSchema = z.enum(SLOT_CLOSE_REASON_OPTIONS);

/** 지금 판매 전(게시예정·게시중)이고 홀딩 중이 아닌 매물만. slot-edit.ts slotEditProblem과 같은 답 */
function editableNow(now: Date): SQL {
  return and(
    or(slotStatusIs('scheduled', now), slotStatusIs('published', now)),
    not(slotIsOnHold(now)),
  )!;
}

/** 이 계정이 다루는 매물: 그 샵의 매물이고, 디자이너면 자기 디자이너 것만(S-415) */
function ownSlots(scope: ShopScope): SQL {
  return and(eq(slots.shopId, scope.shopId), ownDesignerCondition(scope, slots.designerId))!;
}

/** 막힌 이유(코드)를 원장님에게 보여줄 문구와 함께 돌려준다 */
function failWith(problem: keyof typeof SLOT_EDIT_MESSAGES): Result<never> {
  return fail(problem, SLOT_EDIT_MESSAGES[problem]);
}

/** 그 샵의 매물 한 건. 다른 샵 매물, 디자이너가 연 남의 매물('정하지 않음' 포함), id 모양이 아니면 null */
export async function selectSlotForEdit(
  db: Pick<Db, 'select'>,
  scope: ShopScope,
  slotId: string,
): Promise<SlotForEdit | null> {
  if (!slotIdSchema.safeParse(slotId).success) return null;
  const [row] = await db
    .select({
      id: slots.id,
      menuId: slots.menuId,
      menuName: slots.menuName,
      status: slots.status,
      startAt: slots.startAt,
      endAt: slots.endAt,
      publishAt: slots.publishAt,
      discountRate: slots.discountRate,
      newCustomerOnly: slots.newCustomerOnly,
      holdCustomerId: slots.holdCustomerId,
      holdExpiresAt: slots.holdExpiresAt,
      closeReason: slots.closeReason,
    })
    .from(slots)
    .where(and(eq(slots.id, slotId), ownSlots(scope)));
  if (!row) return null;
  // status와 마감 사유는 DB 제약(slots_status_check 등), 할인율은 저장할 때 선택지만 받는다
  return {
    ...row,
    status: row.status as SlotStatus,
    discountRate: row.discountRate as DiscountRate,
    closeReason: row.closeReason as SlotCloseReason | null,
  };
}

/** 지금 고칠 수 있는지 본다. 없는 매물이거나 고칠 수 없으면 이유 */
export async function checkEditable(
  db: Pick<Db, 'select'>,
  scope: ShopScope,
  slotId: string,
  now: Date,
): Promise<Result<SlotForEdit>> {
  const slot = await selectSlotForEdit(db, scope, slotId);
  if (!slot) return failWith('SLOT_NOT_FOUND');
  const problem = slotEditProblem(slot, now);
  return problem ? failWith(problem) : ok(slot);
}

/** 조건부 저장이 막혔을 때 이유. 다시 읽었더니 고칠 수 있으면 그사이 상태가 바뀐 것이다 */
async function blockedReason(
  db: Pick<Db, 'select'>,
  scope: ShopScope,
  slotId: string,
  now: Date,
): Promise<Result<never>> {
  const checked = await checkEditable(db, scope, slotId, now);
  return checked.ok ? failWith('SLOT_CHANGED') : checked;
}

/**
 * 판매 전 매물을 마감한다(S-206). 사유와 시각을 남긴다. 마감한 매물은 겹침 검사에서 빠진다.
 * 샵 작업 기록은 부른 쪽이 남긴다: [마감]은 매물마다, 부분 마감은 여러 매물을 샵 한 줄로(MEMBER-18)
 */
export async function closeSlotInDb(
  db: Pick<Db, 'select' | 'update'>,
  scope: ShopScope,
  slotId: string,
  reason: unknown,
  now: Date,
): Promise<Result<{ reason: z.infer<typeof closeReasonSchema> }>> {
  const parsed = closeReasonSchema.safeParse(reason);
  if (!parsed.success) return fail('INVALID_CLOSE_REASON', '마감 사유를 골라 주세요');
  if (!slotIdSchema.safeParse(slotId).success) return failWith('SLOT_NOT_FOUND');

  const [row] = await db
    .update(slots)
    .set({ status: 'closed', closedAt: now, closeReason: parsed.data })
    .where(and(eq(slots.id, slotId), ownSlots(scope), editableNow(now)))
    .returning({ id: slots.id });
  return row ? ok({ reason: parsed.data }) : blockedReason(db, scope, slotId, now);
}

/** 고친 매물. changed는 샵 작업 기록에 남길 바뀐 칸 이름이다(MEMBER-18). 화면에는 보내지 않는다 */
export type UpdatedSlot = SavedSlot & { changed: SlotChange[] };

/**
 * 판매 전 매물을 ①②③ 고른 값으로 고친다. 등록(createSlotInDb)과 같은 검증을 하고, 겹침에서는 자기 자신을 뺀다.
 * 메뉴 값은 고칠 때의 값을 다시 복사하고 할인가는 서버가 다시 계산한다.
 * 게시 시각: 이미 게시중인 매물은 그대로 둔다. 관심 지역 새 매물 알림(C-601)이 publish_at으로 "그날 새로 올라온 매물"을
 * 모으므로, 고칠 때마다 바꾸면 며칠 전 매물이 새 매물로 다시 알려진다(#169 리뷰). 그래서 게시중 매물은 48시간 안으로만
 * 옮길 수 있다(editStartWindow). 게시예정 매물은 등록처럼 새 시작 시각으로 게시 시각을 다시 정한다(publishPlan, S-205)
 * 화면을 연 때의 값(input.opened)과 지금 값이 다르면 저장하지 않고 다른 사람이 바꿨다고 알린다(SLOT-19)
 */
export async function updateSlotInDb(
  db: Pick<Db, 'transaction'>,
  scope: ShopScope,
  slotId: string,
  input: unknown,
  now: Date,
): Promise<Result<UpdatedSlot>> {
  const pricing = parseSlotPricing(input);
  if (!pricing) return fail('INVALID_DISCOUNT_RATE', SLOT_PRICING_ERROR);

  try {
    return await db.transaction(async (tx) => {
      // 고칠 수 없는 매물이면 시간·메뉴 검증보다 그 이유를 먼저 알려준다
      const editable = await checkEditable(tx, scope, slotId, now);
      if (!editable.ok) return editable;
      if (slotEditedByOther(editable.data, input)) return failWith('EDITED_BY_OTHER');

      const window = editStartWindow(editable.data, now);
      const draft = await validateSlotDraft(tx, scope, input, now, {
        excludeSlotId: slotId,
        window,
      });
      if (!draft.ok) return draft;
      const values = slotValuesFrom(draft.data, pricing);
      // 게시중이면 게시 시각은 그대로 두고 상태만 게시중으로 적는다(게시 시각이 지나 저절로 게시중이 된 게시예정 매물 포함)
      const plan = window === 'advance' ? publishPlan(draft.data.start, now) : null;
      // 저장할 줄을 잠그고 저장하기 바로 전 값을 읽는다. 바뀐 칸을 정확히 적고, 거의 동시에 저장한 다른 사람을 기다린 뒤 다시 비교한다
      const [before] = await tx
        .select()
        .from(slots)
        .where(and(eq(slots.id, slotId), ownSlots(scope)))
        .for('update');
      if (!before) return failWith('SLOT_NOT_FOUND');
      if (slotEditedByOther(before, input)) return failWith('EDITED_BY_OTHER');
      const [row] = await tx
        .update(slots)
        .set({ ...values, ...(plan ?? { status: 'published' }) })
        .where(and(eq(slots.id, slotId), ownSlots(scope), editableNow(now)))
        .returning({ id: slots.id });
      if (!row) return blockedReason(tx, scope, slotId, now);
      return ok({
        slotId: row.id,
        salePrice: values.salePrice,
        publishAt: plan ? scheduledPublishAt(plan) : null,
        changed: slotChanges(before, values),
      });
    });
  } catch (error) {
    return overlapFailure(error);
  }
}
