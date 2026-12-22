// 홀딩할 수 있는 매물인지 (C-404, X-304). DB를 보지 않는 계산만 둔다. now는 서버 시각.
// 매물 상태는 정민석 연결 #16(slot-status)으로 계산한다. W10의 DB 업데이트 조건(slotStatusIs·slotIsOnHold)과 같은 규칙이다.
// 새 홀딩은 시작 20분 전까지만 받는다(BOOKING_CLOSE_MINUTES, #931). 이미 잡은 홀딩은 그 뒤에도 끝까지 결제할 수 있다.

import { getSlotStatus, isSlotOnHold } from '@/features/slot-status/slot-status';
import { bookingCutoff } from '@/server/policy';

import type { CheckoutSlot } from './checkout-store';

/** 막히는 이유. 홀딩할 수 있거나 이미 내 홀딩이면 null. 신규 고객 전용(DB 조회)은 따로 본다 */
export function holdBlockReason(
  slot: CheckoutSlot,
  customerId: string,
  now: Date,
): 'SLOT_NOT_AVAILABLE' | 'HELD_BY_OTHER' | null {
  if (getSlotStatus(slot, now) !== 'published') return 'SLOT_NOT_AVAILABLE';
  if (isMyActiveHold(slot, customerId, now)) return null;
  // 다른 고객이 결제 중이어도 '예약할 수 없음'으로 알린다. 그 홀딩이 풀려도 예약할 수 없다
  if (slot.startAt.getTime() <= bookingCutoff(now).getTime()) return 'SLOT_NOT_AVAILABLE';
  if (isSlotOnHold(slot, now)) return 'HELD_BY_OTHER';
  return null;
}

/**
 * 이 고객의 살아 있는 홀딩인지(게시중이고, 홀딩한 사람이 이 고객이고, 만료 전). 예약 확인 화면·결제 시작에서 본다.
 * 시작 20분 전 마감(#931)은 새 홀딩에만 걸어서 여기서는 보지 않는다
 */
export function isMyActiveHold(slot: CheckoutSlot, customerId: string, now: Date): boolean {
  return (
    getSlotStatus(slot, now) === 'published' &&
    isSlotOnHold(slot, now) &&
    slot.holdCustomerId === customerId
  );
}
