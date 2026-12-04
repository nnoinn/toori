// 매물 배지·홀딩 판단 (C-203, C-308, C-404). 목록(J4)과 상세(J7)가 같이 쓴다. 서버 시각으로 정한다.
// 신규 고객 전용(C-306)은 고객 화면에 배지로 보여 주지 않는다(11/16 nnoinn, #459). 기존 손님에게 매물을 빼는 것은 서버 조회가 하고,
// 원장님 화면의 신규 고객 전용 표시는 그대로다. 입력의 newCustomerOnly는 이 규칙을 테스트로 지키려고 남겨 둔다

import type { SlotBadgeKind } from '@/components/ui/slot-badge';
import { isSlotOnHold } from '@/features/slot-status/slot-status';
import { getSlotTimeFlags } from '@/server/policy';

export type SlotBadgeInput = {
  startAt: Date;
  newCustomerOnly: boolean;
  holdCustomerId: string | null;
  holdExpiresAt: Date | null;
  /**
   * 같은 묶음(같은 샵·겹치는 시간·같은 디자이너나 빈 이름)의 다른 매물을 다른 손님이 결제 중인지(S-110, 연결 21).
   * 조회가 sameTimeHeldSql(now, 보는 손님)로 채운다. 보는 손님 본인의 홀딩은 빠져 있다. 없으면 거짓으로 본다
   */
  sameTimeHeld?: boolean;
};

/**
 * 지금 다른 고객이 홀딩 중인지. 내가 홀딩한 매물은 아니다.
 * 같은 묶음의 다른 매물을 다른 손님이 결제 중이어도 이 매물은 막혀서 결제 중으로 본다(S-110)
 */
export function isHeldByOther(slot: SlotBadgeInput, customerId: string | null, now: Date): boolean {
  if (isHeldByMe(slot, customerId, now)) return false;
  return (
    (isSlotOnHold(slot, now) && (customerId === null || slot.holdCustomerId !== customerId)) ||
    slot.sameTimeHeld === true
  );
}

/** 지금 내가 홀딩 중인지(#57 답: 본인용 표시) */
export function isHeldByMe(slot: SlotBadgeInput, customerId: string | null, now: Date): boolean {
  return customerId !== null && isSlotOnHold(slot, now) && slot.holdCustomerId === customerId;
}

/** 카드·상세 배지. 순서는 공통 UI SlotBadges가 다시 맞춘다 */
export function slotBadges(
  slot: SlotBadgeInput,
  customerId: string | null,
  now: Date,
): SlotBadgeKind[] {
  const flags = getSlotTimeFlags(slot.startAt, now);
  const badges: SlotBadgeKind[] = [];
  if (flags.nonRefundable) badges.push('nonRefundable');
  if (flags.imminent) badges.push('imminent');
  if (isHeldByOther(slot, customerId, now)) badges.push('onHold');
  return badges;
}

/**
 * 시간대 카드 배지(#308). 가장 빠른 시작이 임박이면 임박. 신규 고객 전용은 붙이지 않는다(#459).
 * 환불 불가는 고르는 시각에 따라 달라서 카드에는 붙이지 않는다(상세에서 시각을 고르면 붙는다).
 * 홀딩은 시간대가 아니라 손님이 고른 시각 하나에 걸리므로 결제 중 배지도 없다
 */
export function windowBadges(
  window: { earliestStartAt: Date; newCustomerOnly: boolean },
  now: Date,
): SlotBadgeKind[] {
  const badges: SlotBadgeKind[] = [];
  if (getSlotTimeFlags(window.earliestStartAt, now).imminent) badges.push('imminent');
  return badges;
}
