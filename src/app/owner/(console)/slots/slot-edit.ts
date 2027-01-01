// 매물 수정·마감 규칙 (O10, S-206). 화면('use client')과 서버가 같이 쓴다.
// 판매 전(게시예정·게시중)이고 홀딩 중이 아닌 매물만 고치거나 마감할 수 있다(O1 canEditSlot과 같은 답).
// 막히면 이유를 원장님에게 알려준다. 매물을 지우는 기능은 없다.

import { z } from 'zod';

import type { SlotCloseReason } from '@/db/schema/slots';
import {
  getSlotStatus,
  isSlotOnHold,
  type SlotHoldInput,
  type SlotStatusInput,
} from '@/features/slot-status/slot-status';

import { EDITED_BY_OTHER } from '../edited-by-other';
import type { StartWindow } from './slot-time';

/** 마감 사유 이름(목록에 보여준다) */
export const SLOT_CLOSE_REASON_LABELS: Record<SlotCloseReason, string> = {
  other_channel: '다른 곳 예약',
  mistake: '잘못 올림',
  other: '기타',
  // 원장님이 고르는 사유가 아니다(아래 SLOT_CLOSE_REASON_OPTIONS에는 넣지 않는다, #308 ④)
  hold_released: '결제 없이 홀딩 끝남',
  // 운영자가 문제 매물을 강제 마감한 것(#373 ④). 원장님이 고르는 사유가 아니다
  admin: '운영자 마감',
  // 원장님이 탈퇴할 때 판매 전 매물을 한꺼번에 마감한 것(#154). 원장님이 고르는 사유가 아니다
  account_withdrawal: '계정 탈퇴로 일괄 마감',
  // 같은 시간의 다른 매물이 예약돼서 저절로 마감한 것(S-110). 원장님이 고르는 사유가 아니다
  same_time_booked: '같은 시간 예약',
  // 디자이너를 숨기면서 그 디자이너의 판매 전 매물을 한꺼번에 마감한 것(S-414). 원장님이 고르는 사유가 아니다
  designer_hidden: '디자이너 숨김',
};

/**
 * 원장님이 [마감]에서 고르는 사유(S-206). 서버도 이 셋만 받는다.
 * 원장님 탈퇴 때 일괄 마감 사유(기술 가이드 7장, P1)처럼 원장님이 고르지 않는 사유는 넣지 않는다
 */
export const SLOT_CLOSE_REASON_OPTIONS = [
  'other_channel',
  'mistake',
  'other',
] as const satisfies readonly SlotCloseReason[];

export type SlotEditProblem =
  | 'SLOT_NOT_FOUND'
  | 'SLOT_ON_HOLD'
  | 'SLOT_RESERVED'
  | 'SLOT_CLOSED'
  | 'SLOT_CLOSED_SAME_TIME'
  | 'SLOT_ENDED'
  | 'SLOT_CHANGED'
  | 'EDITED_BY_OTHER';

export const SLOT_EDIT_MESSAGES: Record<SlotEditProblem, string> = {
  SLOT_NOT_FOUND: '매물을 찾을 수 없어요',
  SLOT_ON_HOLD: '고객이 결제 중이라 지금은 고치거나 마감할 수 없어요. 잠시 뒤에 다시 해 주세요',
  SLOT_RESERVED: '이미 예약된 매물이라 고치거나 마감할 수 없어요',
  SLOT_CLOSED: '이미 마감된 매물이에요',
  // 원장님이 마감한 적이 없어서 까닭을 적는다(S-110)
  SLOT_CLOSED_SAME_TIME: '같은 시간에 예약이 들어와 자동으로 마감된 매물이에요',
  SLOT_ENDED: '판매가 끝난 매물이라 고치거나 마감할 수 없어요',
  SLOT_CHANGED: '매물 상태가 바뀌었어요. 화면을 새로 보고 다시 해 주세요',
  EDITED_BY_OTHER: EDITED_BY_OTHER.message,
};

/** 지금 고치거나 마감할 수 없는 이유. 할 수 있으면 null */
export function slotEditProblem(
  slot: SlotStatusInput & SlotHoldInput & { closeReason?: SlotCloseReason | null },
  now: Date,
): SlotEditProblem | null {
  switch (getSlotStatus(slot, now)) {
    case 'scheduled':
    case 'published':
      return isSlotOnHold(slot, now) ? 'SLOT_ON_HOLD' : null;
    case 'reserved':
      return 'SLOT_RESERVED';
    case 'closed':
      return slot.closeReason === 'same_time_booked' ? 'SLOT_CLOSED_SAME_TIME' : 'SLOT_CLOSED';
    default:
      return 'SLOT_ENDED';
  }
}

const NO_MORE_EDIT: readonly SlotEditProblem[] = [
  'SLOT_NOT_FOUND',
  'SLOT_RESERVED',
  'SLOT_CLOSED',
  'SLOT_CLOSED_SAME_TIME',
  'SLOT_ENDED',
];

/**
 * 수정 화면을 연 사이 더 고칠 수 없게 됐는지(SLOT-28, #1034 106번). 그러면 화면을 새로 읽어 입력 칸 대신 까닭을 보여 준다.
 * 손님이 결제 중인 때(SLOT_ON_HOLD)는 결제하지 않고 나가면 다시 저장할 수 있어서 고른 값을 그대로 둔다
 */
export function cannotEditAnymore(code: string): boolean {
  return (NO_MORE_EDIT as readonly string[]).includes(code);
}

/**
 * 고칠 때 고를 수 있는 시작 시각 범위(S-205, 11/9 정민석). 이미 고객에게 보이는(게시중) 매물은 48시간 안으로만
 * 옮길 수 있어서 다시 게시예정으로 숨지 않는다. 게시예정 매물은 새로 올릴 때처럼 14일 안에서 고른다
 */
export function editStartWindow(slot: SlotStatusInput, now: Date): StartWindow {
  return getSlotStatus(slot, now) === 'published' ? 'published' : 'advance';
}

const slotValuesSchema = z.object({
  menuId: z.string(),
  startAt: z.iso.datetime({ offset: true }),
  discountRate: z.number(),
  newCustomerOnly: z.boolean(),
});

/** 수정 화면에서 고치는 값 네 가지. 화면을 연 때의 값을 저장할 때 같이 보낸다(SLOT-19) */
export type OpenedSlot = z.infer<typeof slotValuesSchema>;

type SlotValues = {
  menuId: string;
  startAt: Date;
  discountRate: number;
  newCustomerOnly: boolean;
};

/** 매물의 지금 값을 화면에 넘길 모양으로 */
export function openedValues(slot: SlotValues): OpenedSlot {
  return {
    menuId: slot.menuId,
    startAt: slot.startAt.toISOString(),
    discountRate: slot.discountRate,
    newCustomerOnly: slot.newCustomerOnly,
  };
}

const sameSlotValues = (slot: SlotValues, values: OpenedSlot) =>
  slot.menuId === values.menuId &&
  slot.startAt.getTime() === new Date(values.startAt).getTime() &&
  slot.discountRate === values.discountRate &&
  slot.newCustomerOnly === values.newCustomerOnly;

/**
 * 화면을 연 사이 다른 사람이 고쳤는지: 지금 값이 연 때의 값(opened)과 다르면 true. 고친 시각은 손님이 홀딩만 해도 바뀌어서 보지 않는다.
 * 지금 값이 저장하려는 값과 이미 같으면 막지 않는다(저장됐는데 답을 받지 못해 다시 누른 때).
 * 연 때의 값을 보내지 않았으면 비교할 수 없으므로 고친 것으로 본다
 */
export function slotEditedByOther(slot: SlotValues, input: unknown): boolean {
  const parsed = slotValuesSchema.extend({ opened: slotValuesSchema }).safeParse(input);
  if (!parsed.success) return true;
  return !sameSlotValues(slot, parsed.data.opened) && !sameSlotValues(slot, parsed.data);
}
